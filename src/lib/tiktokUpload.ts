import { supabaseAdmin } from "./supabaseAdmin";
import { getTikTokAccessToken } from "./tiktok";
import { freshAccountToken } from "./freshAccountToken";

type UploadToTikTokArgs = {
  platformAccountId: string;
  refreshToken: string;
  accessToken?: string | null;
  expiresAt?: string | null;

  bucket: string;
  storagePath: string;

  title: string;
  privacyLevel?: string;
  allowComments?: boolean;
  allowDuet?: boolean;
  allowStitch?: boolean;
  brandOrganicToggle?: boolean;
  brandContentToggle?: boolean;
  /** Optional post_info fields (is_aigc, video_cover_timestamp_ms) from postOptions.ts. */
  extraPostInfo?: Record<string, unknown>;
  /** Called right before the request that publishes; until then nothing can be public. */
  onPublish?: () => void;
};

function assertOk(condition: any, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

const APP_URL = (process.env.NEXT_PUBLIC_APP_URL || "https://clipdash.org").replace(/\/+$/, "");

export async function uploadSupabaseVideoToTikTok(args: UploadToTikTokArgs): Promise<{
  publishId: string;
}> {
  const {
    platformAccountId,
    refreshToken,
    accessToken: existingAccessToken,
    expiresAt: existingExpiresAt,
    bucket,
    storagePath,
    title,
    privacyLevel = "PUBLIC_TO_EVERYONE",
    allowComments = false,
    allowDuet = false,
    allowStitch = false,
    brandOrganicToggle = false,
    brandContentToggle = false,
    extraPostInfo = {},
    onPublish,
  } = args;

  assertOk(refreshToken, "Missing refreshToken");
  assertOk(bucket, "Missing bucket");
  assertOk(storagePath, "Missing storagePath");
  assertOk(process.env.TIKTOK_PROXY_SECRET, "Missing TIKTOK_PROXY_SECRET env var");

  // 1) Get fresh access token (a renewed pair is saved to the account's own row)
  const accessToken = await freshAccountToken(
    supabaseAdmin,
    { id: platformAccountId, access_token: existingAccessToken, refresh_token: refreshToken, expiry: existingExpiresAt },
    getTikTokAccessToken
  );

  // 2) Build proxy URL — TikTok fetches from clipdash.org (verified domain).
  //    The proxy streams the file from Supabase without buffering it in memory.
  const proxyUrl = `${APP_URL}/api/tiktok-video-proxy?path=${encodeURIComponent(storagePath)}&bucket=${encodeURIComponent(bucket)}&token=${encodeURIComponent(process.env.TIKTOK_PROXY_SECRET)}`;

  // 3) Initialize TikTok PULL_FROM_URL publish. TikTok publishes by itself after this.
  onPublish?.();
  const initRes = await fetch(
    "https://open.tiktokapis.com/v2/post/publish/video/init/",
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${accessToken}`,
        "Content-Type": "application/json; charset=UTF-8",
      },
      body: JSON.stringify({
        post_info: {
          // No caption: the field is left out, and TikTok posts the video without one.
          ...(title ? { title: title.slice(0, 2200) } : {}),
          privacy_level: privacyLevel,
          disable_comment: !allowComments,
          disable_duet: !allowDuet,
          disable_stitch: !allowStitch,
          brand_organic_toggle: brandOrganicToggle,
          brand_content_toggle: brandContentToggle,
          ...extraPostInfo,
        },
        source_info: {
          source: "PULL_FROM_URL",
          video_url: proxyUrl,
        },
      }),
    }
  );

  if (!initRes.ok) {
    const text = await initRes.text();
    throw new Error(`TikTok upload init failed: ${initRes.status} ${text}`);
  }

  const initData = await initRes.json();

  if (initData.error?.code && initData.error.code !== "ok") {
    throw new Error(`TikTok upload init error: ${initData.error.code} - ${initData.error.message}`);
  }

  const publishId = initData.data?.publish_id;

  if (!publishId) {
    throw new Error("TikTok upload init did not return publish_id");
  }

  // Return immediately — caller stores publish_id and polls on subsequent worker ticks
  return { publishId };
}

/** Longest wait for an answer that only tells how an upload is doing. No answer: the next run asks again. */
const STATUS_TIMEOUT_MS = 15_000;

/**
 * Asks TikTok how a publish is going. An answer that says nothing about the post itself (an
 * outage, a rate limit, a login problem) reads as "processing": the video was already handed over.
 *
 * `postId` is the public video id. TikTok only gives it for public posts, once its own review is
 * done, so it can be missing at first. It is read from the raw text because it is a 64-bit number,
 * which JSON.parse would round.
 */
export async function checkTikTokPublishStatus(
  publishId: string,
  accessToken: string,
): Promise<{ status: "processing" | "posted" | "failed"; failReason?: string; postId?: string }> {
  const statusRes = await fetch(
    "https://open.tiktokapis.com/v2/post/publish/status/fetch/",
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${accessToken}`,
        "Content-Type": "application/json; charset=UTF-8",
      },
      body: JSON.stringify({ publish_id: publishId }),
      signal: AbortSignal.timeout(STATUS_TIMEOUT_MS),
    }
  );

  const text = await statusRes.text();
  let data: any = null;
  try {
    data = JSON.parse(text);
  } catch {
    return { status: "processing" };
  }

  if (data?.error?.code === "invalid_publish_id") {
    return { status: "failed", failReason: "TikTok has no record of this upload. Check TikTok before retrying" };
  }
  if (!statusRes.ok) return { status: "processing" };

  const tiktokStatus = data.data?.status;
  if (tiktokStatus === "PUBLISH_COMPLETE") {
    // "publicaly" is TikTok's own spelling.
    const postId = /"publicaly_available_post_id"\s*:\s*\[\s*"?(\d+)/.exec(text)?.[1];
    return postId ? { status: "posted", postId } : { status: "posted" };
  }
  if (tiktokStatus === "FAILED") {
    return { status: "failed", failReason: data.data?.fail_reason || "Unknown reason" };
  }
  return { status: "processing" };
}
