import { supabaseAdmin } from "./supabaseAdmin";
import { GRAPH_INSTAGRAM } from "./platformVersions";

type CreateContainerArgs = {
  igUserId: string;
  accessToken: string;
  bucket: string;
  storagePath: string;
  caption: string;
  mediaType?: "REELS" | "STORIES";
  thumbnailBucket?: string;
  thumbnailPath?: string;
  /** Optional container fields (is_ai_generated, collaborators, ...) from postOptions.ts. */
  extraParams?: Record<string, string>;
};

type CheckAndPublishArgs = {
  containerId: string;
  igUserId: string;
  accessToken: string;
  /**
   * Called once, right before publishing. Return false when another run has taken the post:
   * nothing is published and the result is "processing".
   */
  beforePublish?: () => Promise<boolean>;
};

function assertOk(condition: any, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

async function getSignedDownloadUrl(params: {
  bucket: string;
  path: string;
  expiresInSeconds?: number;
}): Promise<string> {
  const { bucket, path, expiresInSeconds = 60 * 60 } = params; // 1 hour for IG processing

  const { data, error } = await supabaseAdmin.storage
    .from(bucket)
    .createSignedUrl(path, expiresInSeconds);

  if (error || !data?.signedUrl) {
    throw new Error(`Failed to create signed URL: ${error?.message || "unknown error"}`);
  }

  return data.signedUrl;
}

/**
 * Step 1: Create an Instagram Reels container. Returns the container ID.
 * Completes in 2-3 seconds — safe for Vercel Hobby 10s timeout.
 */
export async function createInstagramContainer(args: CreateContainerArgs): Promise<{
  containerId: string;
}> {
  const { igUserId, accessToken, bucket, storagePath, caption, mediaType = "REELS", thumbnailBucket, thumbnailPath, extraParams = {} } = args;

  assertOk(igUserId, "Missing igUserId");
  assertOk(accessToken, "Missing accessToken");
  assertOk(bucket, "Missing bucket");
  assertOk(storagePath, "Missing storagePath");

  const signedUrl = await getSignedDownloadUrl({ bucket, path: storagePath });

  // Detect if file is an image based on extension
  const ext = storagePath.split(".").pop()?.toLowerCase() || "";
  const isImage = ["jpg", "jpeg", "png", "gif", "webp", "bmp"].includes(ext);

  const containerParams = new URLSearchParams({
    access_token: accessToken,
  });

  if (isImage && mediaType === "STORIES") {
    // Image story — no media_type needed, just image_url
    containerParams.set("image_url", signedUrl);
  } else {
    containerParams.set("media_type", mediaType);
    containerParams.set("video_url", signedUrl);
  }

  // Stories don't support captions
  if (mediaType !== "STORIES" && caption) {
    containerParams.set("caption", caption.slice(0, 2200));
  }

  // Reels support cover_url for custom thumbnails (Stories do not)
  if (mediaType === "REELS" && thumbnailBucket && thumbnailPath) {
    try {
      const thumbUrl = await getSignedDownloadUrl({ bucket: thumbnailBucket, path: thumbnailPath });
      containerParams.set("cover_url", thumbUrl);
    } catch (e: any) {
      console.error("[Instagram] Thumbnail URL failed, posting without cover:", e?.message);
    }
  }

  for (const [key, value] of Object.entries(extraParams)) {
    containerParams.set(key, value);
  }

  const postContainer = () =>
    fetch(`${GRAPH_INSTAGRAM}/${igUserId}/media`, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: containerParams,
    });

  let containerRes = await postContainer();

  // Meta doesn't document which API version added is_ai_generated. If it is the
  // parameter being rejected, post without the label rather than fail the post.
  if (!containerRes.ok && containerParams.has("is_ai_generated")) {
    const text = await containerRes.text();
    if (!text.includes("is_ai_generated")) {
      throw new Error(`Instagram container creation failed: ${containerRes.status} ${text}`);
    }
    console.error("[Instagram] is_ai_generated rejected, retrying without the AI label:", text);
    containerParams.delete("is_ai_generated");
    containerRes = await postContainer();
  }

  if (!containerRes.ok) {
    const text = await containerRes.text();
    throw new Error(`Instagram container creation failed: ${containerRes.status} ${text}`);
  }

  const containerData = await containerRes.json();

  if (containerData.error) {
    throw new Error(`Instagram container error: ${containerData.error.message}`);
  }

  const containerId = containerData.id;
  if (!containerId) {
    throw new Error("Instagram container creation succeeded but no container ID returned");
  }

  return { containerId };
}

/**
 * True when Instagram's answer says nothing about the post itself: an outage, a rate limit, or
 * "not ready yet". The next worker run asks again; a published container then reads PUBLISHED.
 */
function isTemporary(status: number, text: string): boolean {
  if (status >= 500 || status === 429) return true;
  let error: any = null;
  try {
    error = JSON.parse(text)?.error;
  } catch {
    return false;
  }
  if (!error) return false;
  // 1, 2: temporary; 4, 17, 32, 613: rate limits; 9007 (subcode 2207027): media not ready.
  return error.is_transient === true || [1, 2, 4, 17, 32, 613, 9007].includes(Number(error.code));
}

/** Longest wait for an answer that only tells how an upload is doing. No answer: the next run asks again. */
const STATUS_TIMEOUT_MS = 15_000;

/**
 * Step 2: Check container status and publish if ready.
 * Completes in 2-3 seconds — safe for Vercel Hobby 10s timeout.
 * An error with `rejected` means Instagram will never publish this container, so a retry has to
 * send the video again.
 */
export async function checkAndPublishInstagramContainer(args: CheckAndPublishArgs): Promise<{
  status: "processing" | "posted" | "error";
  instagramMediaId?: string;
  permalink?: string;
  error?: string;
  rejected?: true;
}> {
  const { containerId, igUserId, accessToken, beforePublish } = args;

  // Check container status
  const statusRes = await fetch(
    `${GRAPH_INSTAGRAM}/${containerId}?fields=status_code,status&access_token=${encodeURIComponent(accessToken)}`,
    { signal: AbortSignal.timeout(STATUS_TIMEOUT_MS) }
  );

  if (!statusRes.ok) {
    const text = await statusRes.text();
    if (isTemporary(statusRes.status, text)) return { status: "processing" };
    // Code 100 is "no such object": the container is gone.
    const gone = /"code":\s*100\b/.test(text);
    return { status: "error", ...(gone ? { rejected: true as const } : {}), error: `Status check failed: ${statusRes.status} ${text}` };
  }

  const statusData = await statusRes.json();
  const statusCode = statusData.status_code;

  if (statusCode === "ERROR") {
    return { status: "error", rejected: true, error: `Instagram media processing failed: ${statusData.status || "Unknown error"}` };
  }

  // PUBLISHED: an earlier run published it but did not get to record that. Publishing again
  // would fail or post twice. Instagram does not give the media ID from the container, so
  // the post is marked posted without one.
  if (statusCode === "PUBLISHED") {
    return { status: "posted" };
  }

  // EXPIRED: Instagram dropped the container (not published within 24 hours). Fail now
  // instead of waiting for the processing timeout. Wording avoids "expired"/"reconnect":
  // the worker sends a reconnect email for those, and this is not a login problem.
  if (statusCode === "EXPIRED") {
    return { status: "error", rejected: true, error: "Instagram dropped the video before it was published. Retry the post." };
  }

  if (statusCode !== "FINISHED") {
    // Still IN_PROGRESS — leave for next cron tick
    return { status: "processing" };
  }

  // FINISHED — publish the container
  if (beforePublish && !(await beforePublish())) return { status: "processing" };

  const publishParams = new URLSearchParams({
    access_token: accessToken,
    creation_id: containerId,
  });

  let publishRes: Response;
  let publishText: string;
  try {
    publishRes = await fetch(
      `${GRAPH_INSTAGRAM}/${igUserId}/media_publish`,
      {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: publishParams,
      }
    );
    publishText = await publishRes.text();
  } catch {
    // The answer was lost, and the post may be live. The next check reads PUBLISHED if it is.
    return { status: "processing" };
  }

  let publishData: any = null;
  try {
    publishData = JSON.parse(publishText);
  } catch {
    // Not JSON; handled below.
  }

  if (!publishRes.ok || publishData?.error) {
    if (isTemporary(publishRes.status, publishText)) return { status: "processing" };
    return {
      status: "error",
      error: publishRes.ok
        ? `Instagram publish error: ${publishData.error.message}`
        : `Instagram publish failed: ${publishRes.status} ${publishText}`,
    };
  }

  const instagramMediaId = publishData?.id;
  // Published, but without an id to link to. It is live, so it must not be reported as failed.
  if (!instagramMediaId) return { status: "posted" };

  // Fetch the permalink so we can link to the post
  let permalink: string | undefined;
  try {
    const plRes = await fetch(
      `${GRAPH_INSTAGRAM}/${instagramMediaId}?fields=permalink&access_token=${encodeURIComponent(accessToken)}`,
      { signal: AbortSignal.timeout(STATUS_TIMEOUT_MS) }
    );
    if (plRes.ok) {
      const plData = await plRes.json();
      permalink = plData.permalink || undefined;
    }
  } catch {
    // Non-critical — we still have the media ID
  }

  return { status: "posted", instagramMediaId, permalink };
}

/** Instagram's own limit for a comment. */
const COMMENT_MAX = 2200;

/**
 * Adds the "First Comment" under a Reel that was just published, with the comment permission the
 * app already asks for (instagram_business_manage_comments). Returns whether Instagram took it;
 * never throws, because the post itself is already live.
 */
export async function postInstagramFirstComment(args: {
  mediaId: string;
  accessToken: string;
  text: string;
}): Promise<boolean> {
  try {
    const res = await fetch(`${GRAPH_INSTAGRAM}/${args.mediaId}/comments`, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ message: args.text.slice(0, COMMENT_MAX), access_token: args.accessToken }),
      signal: AbortSignal.timeout(STATUS_TIMEOUT_MS),
    });
    const text = await res.text();
    if (res.ok && !JSON.parse(text)?.error) return true;
    console.error(`[Instagram] First comment not posted for ${args.mediaId}: ${res.status} ${text.slice(0, 300)}`);
  } catch (e: any) {
    console.error(`[Instagram] First comment not posted for ${args.mediaId}:`, e?.message);
  }
  return false;
}
