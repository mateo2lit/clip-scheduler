import { supabaseAdmin } from "./supabaseAdmin";
import { getXAccessToken } from "./x";
import { freshAccountToken } from "./freshAccountToken";
import { ByteReader } from "./linkedinUpload";
import { shortenForX } from "./captionText";
import { isXUsageCap } from "./postingRules";

type XAccountArgs = {
  platformAccountId: string;
  refreshToken: string;
  accessToken?: string | null;
  expiresAt?: string | null;
};

type StartXVideoArgs = XAccountArgs & {
  bucket: string;
  storagePath: string;
};

function assertOk(condition: any, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

/**
 * A token that works now. X's refresh tokens work once, so a renewed pair is saved to the
 * account's own row, whoever scheduled the post.
 */
function xToken(args: XAccountArgs): Promise<string> {
  return freshAccountToken(
    supabaseAdmin,
    { id: args.platformAccountId, access_token: args.accessToken, refresh_token: args.refreshToken, expiry: args.expiresAt },
    getXAccessToken
  );
}

const CHUNK_SIZE = 4 * 1024 * 1024; // 4 MB chunks
const MEDIA_UPLOAD_BASE = "https://api.x.com/2/media/upload";

/** The state X reports for an uploaded video; nothing reported means there is nothing left to do. */
type XProcessingInfo = { state?: string; error?: { message?: string } } | undefined;
const readProcessingInfo = (body: any): XProcessingInfo => body?.data?.processing_info ?? body?.processing_info;
const processingFailed = (info: XProcessingInfo) =>
  `X couldn't process the video: ${info?.error?.message || "no reason given"}`;

/** Longest wait for an answer that only tells how an upload is doing. No answer: the next run asks again. */
const STATUS_TIMEOUT_MS = 15_000;

/**
 * Ends the saved media id of a video that X had nothing left to do for when the upload ended. X only
 * answers status questions about videos it is processing, so such a video is never asked about.
 */
const NOTHING_TO_PROCESS = ":ready";

/**
 * Phase 1: uploads the video and returns X's media id, to be saved and passed on as it is. X then
 * processes it, which can take minutes, so the post is made on a later run (checkXVideo, then
 * createXVideoPost). Nothing is public yet. X keeps an unused video for 24 hours.
 */
export async function startXVideo(args: StartXVideoArgs): Promise<{ mediaId: string }> {
  const { refreshToken, bucket, storagePath } = args;

  assertOk(refreshToken, "Missing refreshToken");
  assertOk(bucket, "Missing bucket");
  assertOk(storagePath, "Missing storagePath");

  // 1) Get fresh access token
  const accessToken = await xToken(args);

  // 2) Download video bytes from Supabase storage
  const { data: signedData, error: signedErr } = await supabaseAdmin.storage
    .from(bucket)
    .createSignedUrl(storagePath, 120);

  if (signedErr || !signedData?.signedUrl) {
    throw new Error(`Failed to create signed URL: ${signedErr?.message || "unknown"}`);
  }

  // Only the size is needed up front; each segment is read from the stream as it is sent.
  // Loading a large video whole gets a worker run killed for memory (see CLAUDE.md).
  const videoRes = await fetch(signedData.signedUrl);
  if (!videoRes.ok) {
    throw new Error(`Failed to download video from storage: ${videoRes.status}`);
  }

  const sizeHeader = videoRes.headers.get("content-length");
  const totalBytes = sizeHeader ? Number(sizeHeader) : NaN;
  if (!videoRes.body || !Number.isFinite(totalBytes)) {
    throw new Error(`Failed to download video from storage: no file size (${videoRes.status})`);
  }
  const video = new ByteReader(videoRes.body);

  if (totalBytes <= 0) {
    await video.cancel();
    throw new Error("Video file is empty");
  }

  // 3) INIT the media upload
  const initRes = await fetch(`${MEDIA_UPLOAD_BASE}/initialize`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${accessToken}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      total_bytes: totalBytes,
      media_type: "video/mp4",
      media_category: "tweet_video",
    }),
  });

  if (!initRes.ok) {
    const text = await initRes.text();
    await video.cancel();
    throw new Error(`X media INIT failed: ${initRes.status} ${text}`);
  }

  const initData = await initRes.json();
  const mediaId: string = initData.data?.id;

  if (!mediaId) {
    await video.cancel();
    throw new Error("X media INIT did not return media id");
  }

  // 4) APPEND chunks
  const totalChunks = Math.ceil(totalBytes / CHUNK_SIZE);

  try {
    for (let i = 0; i < totalChunks; i++) {
      const start = i * CHUNK_SIZE;
      const end = Math.min(start + CHUNK_SIZE, totalBytes);
      const chunk = await video.read(end - start);

      const appendForm = new FormData();
      appendForm.append("segment_index", String(i));
      appendForm.append("media", new Blob([chunk], { type: "video/mp4" }));

      const appendRes = await fetch(`${MEDIA_UPLOAD_BASE}/${mediaId}/append`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${accessToken}`,
        },
        body: appendForm,
      });

      if (!appendRes.ok) {
        const text = await appendRes.text();
        throw new Error(`X media APPEND (segment ${i}) failed: ${appendRes.status} ${text}`);
      }
    }
  } catch (e) {
    await video.cancel();
    throw e;
  }

  // 5) FINALIZE
  const finalizeRes = await fetch(`${MEDIA_UPLOAD_BASE}/${mediaId}/finalize`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${accessToken}`,
    },
  });

  if (!finalizeRes.ok) {
    const text = await finalizeRes.text();
    throw new Error(`X media FINALIZE failed: ${finalizeRes.status} ${text}`);
  }

  // Finalized, so the video is X's now. A bad answer here is not a reason to upload it again.
  const finalized = await finalizeRes.json().catch(() => null);
  const info = readProcessingInfo(finalized);
  if (info?.state === "failed") throw new Error(processingFailed(info));

  const done = finalized !== null && (!info || info.state === "succeeded");
  return { mediaId: done ? mediaId + NOTHING_TO_PROCESS : mediaId };
}

/**
 * Phase 2a: asks X whether an uploaded video is ready to post. `rejected`: it never will be.
 * `unknown`: X has nothing to say about it, which its documentation doesn't explain. It can mean
 * that there was nothing to process, so the post is tried once; if X refuses it, the video is gone.
 */
export async function checkXVideo(args: XAccountArgs & { mediaId: string }): Promise<
  { status: "processing" } | { status: "ready"; unknown?: true } | { status: "failed"; error: string; rejected?: true }
> {
  if (args.mediaId.endsWith(NOTHING_TO_PROCESS)) return { status: "ready" };
  const accessToken = await xToken(args);
  const res = await fetch(`${MEDIA_UPLOAD_BASE}?media_id=${encodeURIComponent(args.mediaId)}`, {
    headers: { Authorization: `Bearer ${accessToken}` },
    signal: AbortSignal.timeout(STATUS_TIMEOUT_MS),
  });
  if (!res.ok) {
    const text = await res.text();
    // An outage or a rate limit says nothing about the video; the next run asks again.
    if (res.status >= 500 || (res.status === 429 && !isXUsageCap(text))) return { status: "processing" };
    if (res.status === 401) throw new Error("X refused this login. Please reconnect your X account.");
    if (res.status === 400 || res.status === 404) {
      console.error(`[X] no status for media ${args.mediaId}: ${res.status} ${text.slice(0, 300)}`);
      return { status: "ready", unknown: true };
    }
    return { status: "failed", error: `X media STATUS check failed: ${res.status} ${text}` };
  }
  const info = readProcessingInfo(await res.json());
  if (info?.state === "failed") return { status: "failed", rejected: true, error: processingFailed(info) };
  // No processing_info in the answer means it's done.
  return { status: !info || info.state === "succeeded" ? "ready" : "processing" };
}

type CreateXPostArgs = XAccountArgs & {
  /** Longer texts are cut at X's limit, counted the way X counts. */
  text: string;
  /** Optional create-post fields from xExtras (reply settings, AI and paid-partnership labels). */
  postFields?: Record<string, unknown>;
  /** Called right before the request that publishes; until then nothing can be public. */
  onPublish?: () => void;
};

/** The request that publishes, for posts with and without a video. Never repeated here. */
async function createXPost(args: CreateXPostArgs, extraFields: Record<string, unknown>): Promise<{ tweetId: string }> {
  const accessToken = await xToken(args);

  args.onPublish?.();
  const tweetRes = await fetch("https://api.x.com/2/tweets", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${accessToken}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ ...(args.postFields ?? {}), text: shortenForX(args.text), ...extraFields }),
  });

  if (!tweetRes.ok) {
    const errText = await tweetRes.text();
    throw new Error(`X tweet post failed: ${tweetRes.status} ${errText}`);
  }

  const tweetData = await tweetRes.json();
  const tweetId: string = tweetData.data?.id;
  if (!tweetId) {
    throw new Error("X tweet post did not return tweet id");
  }

  return { tweetId };
}

/** Phase 2b: makes the post with a video that checkXVideo called ready. */
export async function createXVideoPost(args: CreateXPostArgs & { mediaId: string }): Promise<{ tweetId: string }> {
  assertOk(args.refreshToken, "Missing refreshToken");
  return createXPost(args, { media: { media_ids: [args.mediaId.replace(NOTHING_TO_PROCESS, "")] } });
}

// ── Text-only tweet ────────────────────────────────────────────────────────

export async function postTextToX(args: CreateXPostArgs): Promise<{ tweetId: string }> {
  assertOk(args.refreshToken, "Missing refreshToken");
  return createXPost(args, {});
}
