import { Readable } from "node:stream";
import { getYouTubeApi, getYouTubeOAuthClient, readOAuthTokens } from "./youtube";
import { supabaseAdmin } from "./supabaseAdmin";
import { cleanYouTubeText } from "./postingRules";

type UploadToYouTubeArgs = {
  platformAccountId: string;
  refreshToken: string;

  bucket: string;
  storagePath: string;

  title: string;
  description?: string;
  privacyStatus: "private" | "unlisted" | "public";

  thumbnailBucket?: string;
  thumbnailPath?: string;

  categoryId?: string;
  madeForKids?: boolean;
  embeddable?: boolean;
  notifySubscribers?: boolean;
  publicStatsViewable?: boolean;

  /** Optional snippet/status fields (tags, language, AI disclosure, license) from postOptions.ts. */
  extraSnippet?: Record<string, unknown>;
  extraStatus?: Record<string, unknown>;
  /**
   * Extra parts from youtubeExtras (paid promotion, recording date, translations).
   * Each key is requested as its own `part` and sent in the body.
   */
  extraParts?: Record<string, unknown>;
  playlistId?: string;
  /** Called right before the request that publishes; until then nothing can be public. */
  onPublish?: () => void;
};

export const CATEGORY_IDS: Record<string, string> = {
  film: "1",
  autos: "2",
  music: "10",
  pets: "15",
  sports: "17",
  travel: "19",
  gaming: "20",
  comedy: "23",
  entertainment: "24",
  news: "25",
  howto: "26",
  education: "27",
  science: "28",
  nonprofit: "29",
};

function assertOk(condition: any, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

async function getSignedDownloadUrl(params: {
  bucket: string;
  path: string;
  expiresInSeconds?: number;
}): Promise<string> {
  const { bucket, path, expiresInSeconds = 60 * 15 } = params;

  // Supabase signed URLs: createSignedUrl(bucket, path, expiresInSeconds). :contentReference[oaicite:2]{index=2}
  const { data, error } = await supabaseAdmin.storage
    .from(bucket)
    .createSignedUrl(path, expiresInSeconds);

  if (error || !data?.signedUrl) {
    throw new Error(`Failed to create signed URL: ${error?.message || "unknown error"}`);
  }

  return data.signedUrl;
}

/**
 * Converts fetch() Response.body (web ReadableStream) to Node Readable stream.
 */
function toNodeReadable(webStream: ReadableStream<Uint8Array>): Readable {
  // Node 18+ supports Readable.fromWeb
  // @ts-expect-error - types can be finicky depending on TS lib versions
  return Readable.fromWeb(webStream);
}

/**
 * YouTube's error as one plain sentence. The API puts the useful part in a reason code, and its
 * message can be HTML. "quotaExceeded" is Clip Dash's own daily limit across all customers;
 * "uploadLimitExceeded" is that one channel's.
 */
function youtubeUploadError(e: any): Error {
  const detail = e?.errors?.[0] ?? e?.response?.data?.error?.errors?.[0];
  const message = String(e?.message || detail?.message || "YouTube upload failed").replace(/<[^>]*>/g, "").trim();
  const reason = String(detail?.reason ?? "");
  if (["quotaExceeded", "dailyLimitExceeded"].includes(reason) || /quota exceeded|exceeded your quota/i.test(message)) {
    return new Error("YouTube quotaExceeded: the daily upload limit was reached");
  }
  if (reason === "uploadLimitExceeded") {
    return new Error("YouTube uploadLimitExceeded: this channel has reached its own daily upload limit");
  }
  // An outage: YouTube may have taken the video all the same, and its own words don't say which it is.
  const status = Number(e?.response?.status ?? e?.status ?? e?.code);
  if (status >= 500 && status <= 599) return new Error(`YouTube upload failed: ${status} ${message}`);
  return new Error(message);
}

/** Longest wait for each step of setting a thumbnail. */
const THUMBNAIL_TIMEOUT_MS = 15_000;

/**
 * Sets a custom thumbnail. Never throws: it can fail when the channel isn't verified, and the
 * video itself is already up.
 */
export async function setYouTubeThumbnail(
  youtube: ReturnType<typeof getYouTubeApi>,
  videoId: string,
  bucket: string,
  path: string
): Promise<void> {
  try {
    const thumbRes = await fetch(await getSignedDownloadUrl({ bucket, path }), { signal: AbortSignal.timeout(THUMBNAIL_TIMEOUT_MS) });
    if (!thumbRes.ok || !thumbRes.body) return;
    await youtube.thumbnails.set({ videoId, media: { body: toNodeReadable(thumbRes.body) } }, { timeout: THUMBNAIL_TIMEOUT_MS });
  } catch (e: any) {
    console.error(`[YouTube] Failed to set thumbnail for ${videoId}:`, e?.message);
  }
}

export async function uploadSupabaseVideoToYouTube(args: UploadToYouTubeArgs): Promise<{
  youtubeVideoId: string;
}> {
  const {
    platformAccountId,
    refreshToken,
    bucket,
    storagePath,
    privacyStatus,
    thumbnailBucket,
    thumbnailPath,
    categoryId,
    madeForKids,
    embeddable,
    notifySubscribers,
    publicStatsViewable,
    extraSnippet = {},
    extraStatus = {},
    extraParts = {},
    playlistId,
    onPublish,
  } = args;

  assertOk(refreshToken, "Missing refreshToken");
  assertOk(bucket, "Missing bucket");
  assertOk(storagePath, "Missing storagePath");
  assertOk(args.title, "Missing title");
  const { title, description } = cleanYouTubeText(args.title, args.description ?? "");

  // 1) Get OAuth client authenticated for this user (via refresh token)
  const auth = await getYouTubeOAuthClient({ refreshToken });

  // 2) Optional: persist refreshed access token + expiry
  const { accessToken, expiresAt } = readOAuthTokens(auth);
  // A failed save is logged, not thrown: the upload refreshes the token itself each time.
  if (accessToken || expiresAt) {
    try {
      const { error: saveError } = await supabaseAdmin
        .from("platform_accounts")
        .update({
          access_token: accessToken ?? null,
          expiry: expiresAt ? expiresAt.toISOString() : null,
        })
        .eq("id", platformAccountId);
      if (saveError) console.error("[youtube] token save failed:", saveError.message);
    } catch (e: any) {
      console.error("[youtube] token save failed:", e?.message);
    }
  }

  // 3) Create a signed URL to stream the video file from Supabase Storage
  const signedUrl = await getSignedDownloadUrl({ bucket, path: storagePath });

  // 4) Stream download -> stream upload (avoid buffering whole file in memory)
  const res = await fetch(signedUrl);
  if (!res.ok || !res.body) {
    throw new Error(
      `Failed to fetch video from signed URL. status=${res.status} ${res.statusText}`
    );
  }

  const nodeStream = toNodeReadable(res.body);

  // 5) Upload to YouTube via Data API videos.insert
  // Upload method supports media upload. :contentReference[oaicite:3]{index=3}
  const youtube = getYouTubeApi(auth);

  onPublish?.();
  const uploadResp = await youtube.videos.insert({
    // Extra parts are only requested when used, so other uploads send exactly what they always did.
    part: ["snippet", "status", ...Object.keys(extraParts)],
    notifySubscribers: notifySubscribers ?? true,
    requestBody: {
      snippet: {
        title,
        description,
        categoryId: categoryId || undefined,
        ...extraSnippet,
      },
      status: {
        privacyStatus,
        selfDeclaredMadeForKids: madeForKids ?? false,
        embeddable: embeddable ?? true,
        publicStatsViewable: publicStatsViewable ?? true,
        ...extraStatus,
      },
      ...extraParts,
    },
    media: {
      body: nodeStream,
    },
  }).catch((e: any) => {
    throw youtubeUploadError(e);
  });

  const youtubeVideoId = uploadResp.data.id;
  if (!youtubeVideoId) {
    throw new Error("YouTube upload succeeded but no video ID was returned.");
  }

  // Set custom thumbnail if provided
  if (thumbnailPath) await setYouTubeThumbnail(youtube, youtubeVideoId, thumbnailBucket || bucket, thumbnailPath);

  // Add to a playlist if one was chosen. Like the thumbnail, this must not fail an
  // upload that has already succeeded.
  if (playlistId) {
    try {
      await youtube.playlistItems.insert({
        part: ["snippet"],
        requestBody: {
          snippet: {
            playlistId,
            resourceId: { kind: "youtube#video", videoId: youtubeVideoId },
          },
        },
      });
    } catch (plErr: any) {
      console.error(`[YouTube] Failed to add ${youtubeVideoId} to playlist ${playlistId}:`, plErr?.message);
    }
  }

  return { youtubeVideoId };
}
