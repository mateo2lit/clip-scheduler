import { NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { uploadSupabaseVideoToYouTube, CATEGORY_IDS } from "@/lib/youtubeUpload";
import { uploadSupabaseVideoToTikTok, checkTikTokPublishStatus } from "@/lib/tiktokUpload";
import { getTikTokAccessToken } from "@/lib/tiktok";
import { uploadSupabaseVideoToFacebook, postTextToFacebook } from "@/lib/facebookUpload";
import { createInstagramContainer, checkAndPublishInstagramContainer } from "@/lib/instagramUpload";
import { uploadSupabaseVideoToLinkedIn, postTextToLinkedIn } from "@/lib/linkedinUpload";
import {
  uploadToBluesky,
  BLUESKY_DIRECT_UPLOAD_MAX_BYTES,
  startBlueskyVideoJob,
  checkBlueskyVideoJob,
  publishBlueskyVideoPost,
  postTextToBluesky,
} from "@/lib/blueskyUpload";
import { uploadVideoToX, postTextToX } from "@/lib/xUpload";
import { uploadToPinterest, pinterestCoverUrl } from "@/lib/pinterestUpload";
import { uploadToSnapchat } from "@/lib/snapchatUpload";
import { sendPostSuccessEmail, sendPostFailedEmail, sendReconnectEmail, sendGroupSummaryEmail } from "@/lib/email";
import { getYouTubeOAuthClient, getYouTubeApi } from "@/lib/youtube";
import {
  tiktokPostInfoExtras,
  youtubeExtras,
  instagramContainerExtras,
  blueskyExtras,
  pinterestExtras,
  xExtras,
  linkedinExtras,
  hasCoverFrame,
} from "@/lib/postOptions";
import { renderGate, RENDER_FAILED_MESSAGE } from "@/lib/renderGate";
import { getWorkerSecret, getCronSecret } from "@/lib/workerSecret";
import { splitByRound, groupIsFinished } from "@/lib/groupSummary";
import { sameOwner, ACCOUNT_NOT_IN_TEAM_MESSAGE } from "@/lib/ownership";

export const runtime = "nodejs";
export const maxDuration = 300;

const MAX_BATCH = 5;
/** Comfortably past maxDuration (5 min), so only posts from a killed run match. */
const STUCK_POSTING_MINUTES = 15;
/**
 * No post is claimed (and no processing row checked) after this long into a run, so a post is never
 * still uploading when maxDuration (300 s) kills the run. What is left waits for the next run.
 */
const CLAIM_DEADLINE_MS = 200_000;

function requireWorkerAuth(req: Request) {
  const workerSecret = getWorkerSecret();
  if (!workerSecret) throw new Error("WORKER_SECRET is not configured");

  const token = new URL(req.url).searchParams.get("token");
  const authHeader = req.headers.get("authorization") || req.headers.get("Authorization") || "";
  const bearer = authHeader.toLowerCase().startsWith("bearer ") ? authHeader.slice(7).trim() : "";
  const provided = bearer || token?.trim() || "";

  // Accept WORKER_SECRET (manual/external calls) or CRON_SECRET (Vercel cron auto-injection)
  const cronSecret = getCronSecret();
  const valid = provided === workerSecret || (cronSecret && provided === cronSecret);
  if (!valid) throw new Error("Unauthorized worker request");
}

function qs(req: Request) {
  return new URL(req.url).searchParams;
}

function pickFirstNonEmpty(obj: any, keys: string[]) {
  for (const k of keys) {
    const v = obj?.[k];
    if (typeof v === "string" && v.trim().length > 0) return { key: k, value: v };
  }
  return { key: null as string | null, value: null as string | null };
}

async function getNotificationInfo(userId: string) {
  try {
    const { data: user } = await supabaseAdmin.auth.admin.getUserById(userId);
    const email = user?.user?.email;
    if (!email) return null;

    const { data: prefs } = await supabaseAdmin
      .from("notification_preferences")
      .select("notify_post_success, notify_post_failed, notify_reconnect")
      .eq("user_id", userId)
      .maybeSingle();

    return {
      email,
      notifySuccess: prefs?.notify_post_success ?? true,
      notifyFailed: prefs?.notify_post_failed ?? true,
      notifyReconnect: prefs?.notify_reconnect ?? true,
    };
  } catch {
    return null;
  }
}

const RECONNECT_EMAIL_THROTTLE_MS = 24 * 60 * 60 * 1000;

/**
 * Sends the "reconnect your account" email at most once per account per 24 hours. The account's
 * last_reconnect_email_at ("we told the owner to reconnect") is claimed first by a conditional
 * update (unset, or older than 24 h), so two runs can't both send; it is given back if the email
 * was not accepted. With no account on the post, or on any database error (the column missing
 * included), the email is sent as before.
 */
async function sendReconnectEmailThrottled(email: string, provider: string, accountId: string | null | undefined) {
  if (!accountId) {
    await sendReconnectEmail(email, provider);
    return;
  }
  const stamp = new Date().toISOString();
  const cutoff = new Date(Date.now() - RECONNECT_EMAIL_THROTTLE_MS).toISOString();
  const claim = (narrow: (q: any) => any) =>
    narrow(supabaseAdmin.from("platform_accounts").update({ last_reconnect_email_at: stamp }).eq("id", accountId)).select("id");
  let claimed = false;
  try {
    const unset = await claim((q) => q.is("last_reconnect_email_at", null));
    if (unset.error) throw unset.error;
    claimed = (unset.data ?? []).length > 0;
    if (!claimed) {
      const stale = await claim((q) => q.lt("last_reconnect_email_at", cutoff));
      if (stale.error) throw stale.error;
      claimed = (stale.data ?? []).length > 0;
    }
  } catch {
    await sendReconnectEmail(email, provider);
    return;
  }
  if (!claimed) return; // emailed within the last 24 hours
  const accepted = await sendReconnectEmail(email, provider);
  if (accepted === false) {
    try {
      await supabaseAdmin
        .from("platform_accounts")
        .update({ last_reconnect_email_at: null })
        .eq("id", accountId)
        .eq("last_reconnect_email_at", stamp);
    } catch {
      // The marker stays: no further reconnect email for this account for 24 hours.
    }
  }
}

async function checkAndNotifyGroup(groupId: string, userId: string, postTitle: string) {
  try {
    const { data: groupPosts, error } = await supabaseAdmin
      .from("scheduled_posts")
      .select("id, provider, status, last_error, ig_container_created_at, platform_account_id")
      .eq("group_id", groupId);

    if (error || !groupPosts || groupPosts.length === 0) return;

    // If any post is still in a non-terminal state (or awaiting approval), wait for it
    if (!groupIsFinished(groupPosts)) return;

    const info = await getNotificationInfo(userId);
    if (!info) return;

    // After a retry, report only what was just retried; the rest finished in an earlier run.
    const { thisRound: results, earlier } = splitByRound(groupPosts);

    const anyFailed = results.some((r) => !r.ok);

    if (anyFailed ? info.notifyFailed : info.notifySuccess) {
      await sendGroupSummaryEmail(info.email, postTitle, results, earlier);
    }

    // Send reconnect emails for any reconnect-type failures
    for (const p of groupPosts) {
      if (p.status === "failed" && p.last_error) {
        const isReconnectError = p.last_error.includes("not connected") || p.last_error.includes("reconnect") || p.last_error.includes("expired");
        if (isReconnectError && info.notifyReconnect) {
          await sendReconnectEmailThrottled(info.email, p.provider, p.platform_account_id);
        }
      }
    }
  } catch (e) {
    console.error("checkAndNotifyGroup error:", e);
  }
}

/** Bluesky rotates the refresh token on every refresh, so the new pair must be saved. */
async function saveBlueskyTokens(
  acct: { id: string; access_token: string | null; refresh_token: string | null },
  next: { accessJwt: string; refreshJwt: string }
) {
  if (next.accessJwt === acct.access_token && next.refreshJwt === (acct.refresh_token || acct.access_token)) return;
  await supabaseAdmin
    .from("platform_accounts")
    .update({ access_token: next.accessJwt, refresh_token: next.refreshJwt, updated_at: new Date().toISOString() })
    .eq("id", acct.id);
}

async function tryDeleteUploadFile(bucket: string, storagePath: string) {
  try {
    await supabaseAdmin.storage.from(bucket).remove([storagePath]);
  } catch {
    // Non-fatal — storage cleanup failure shouldn't break the worker
  }
}

// The file is shared by every post of the upload, in any group. Delete it only when all of
// them are posted: a failed post keeps it so Retry still has the video, and a draft, a post
// awaiting approval or one still scheduled/posting/processing would lose its video otherwise.
async function checkAndMaybeDeleteFile(
  uploadId: string | null | undefined,
  bucket: string,
  storagePath: string
): Promise<void> {
  if (!uploadId) return;
  try {
    const { data: uploadPosts, error } = await supabaseAdmin
      .from("scheduled_posts")
      .select("status")
      .eq("upload_id", uploadId);
    if (error || !uploadPosts || uploadPosts.length === 0) return;
    if (!uploadPosts.every((p: any) => p.status === "posted")) return;
    await tryDeleteUploadFile(bucket, storagePath);
    await supabaseAdmin
      .from("uploads")
      .update({ storage_deleted: true })
      .eq("id", uploadId);
  } catch {
    // Non-fatal
  }
}

/** Shown when the platform took the post but saving "posted" failed. Also the marker the sweep looks for. */
const MAYBE_POSTED_MSG =
  "This post may have been published, but Clip Dash couldn't save that. Check the platform before retrying, or it may post twice.";
const SAVE_POSTED_RETRY_DELAYS_MS = [250, 750, 1500];

/**
 * Writes the "posted" update after the platform accepted the post, retrying briefly. Returns
 * false if it never succeeds; the caller then skips notifications and cleanup and must not mark
 * the row failed (a Retry would post it twice). With `park`, a best-effort second write leaves
 * the row in "posting" with MAYBE_POSTED_MSG and the platform post id, so the stuck-post sweep
 * fails it with that message instead of "Please retry". If the database is down this write fails
 * too, and the sweep falls back to its usual message.
 */
async function savePosted(
  postId: string,
  patch: { platform_post_id?: string | null; [key: string]: unknown },
  park: { fromStatus: "posting" | "ig_processing" } | null
): Promise<boolean> {
  let lastError = "";
  for (let attempt = 0; attempt <= SAVE_POSTED_RETRY_DELAYS_MS.length; attempt++) {
    if (attempt > 0) await new Promise((r) => setTimeout(r, SAVE_POSTED_RETRY_DELAYS_MS[attempt - 1]));
    try {
      const { error } = await supabaseAdmin.from("scheduled_posts").update(patch).eq("id", postId);
      if (!error) return true;
      lastError = error.message;
    } catch (e: any) {
      lastError = e?.message || String(e);
    }
  }
  console.error(`[mark-posted-failed] post=${postId} platform_post_id=${patch.platform_post_id ?? "none"}: ${lastError}`);
  if (park) {
    try {
      await supabaseAdmin
        .from("scheduled_posts")
        .update({ status: "posting", platform_post_id: patch.platform_post_id ?? null, last_error: MAYBE_POSTED_MSG })
        .eq("id", postId)
        .eq("status", park.fromStatus);
    } catch {
      // Best effort: the sweep still fails the row, with its generic message
    }
  }
  return false;
}

async function runWorker(req: Request) {
  requireWorkerAuth(req);
  const startedAt = Date.now();
  const timeUp = () => Date.now() - startedAt > CLAIM_DEADLINE_MS;
  // Rows read but not looked at because the time was up.
  let stoppedEarly = false;
  let left = 0;

  const params = qs(req);
  const nowIso = new Date().toISOString();

  const postId = params.get("postId");
  const retryFailed = params.get("retryFailed") === "1";
  const debug = params.get("debug") === "1";
  const setUploadId = params.get("setUploadId"); // optional debug override

  const DEFAULT_BUCKET = process.env.UPLOADS_BUCKET || "uploads";

  // ── Fail posts whose worker run died mid-upload ────────────────────────────
  // A claimed post sits in "posting" only while one run uploads it. Runs are capped at
  // maxDuration, so a post still "posting" long after its claim (ig_container_created_at
  // is stamped at claim time) belongs to a run that was killed and would never finish.
  {
    const stuckCutoff = new Date(Date.now() - STUCK_POSTING_MINUTES * 60 * 1000).toISOString();
    const stuckMsg = "The upload stopped before it finished (it may have taken too long). Please retry.";
    // Rows savePosted() could not mark posted already carry MAYBE_POSTED_MSG; fail them with it.
    const { data: maybePosted } = await supabaseAdmin
      .from("scheduled_posts")
      .update({ status: "failed" })
      .eq("status", "posting")
      .eq("last_error", MAYBE_POSTED_MSG)
      .lt("ig_container_created_at", stuckCutoff)
      .select("id, user_id, provider, group_id, title");
    for (const p of maybePosted ?? []) {
      if (p.group_id) {
        await checkAndNotifyGroup(p.group_id, p.user_id, p.title ?? "Untitled");
      } else {
        const info = await getNotificationInfo(p.user_id);
        if (info?.notifyFailed) await sendPostFailedEmail(info.email, p.title ?? "Untitled", p.provider || "youtube", MAYBE_POSTED_MSG);
      }
    }
    const { data: stuck } = await supabaseAdmin
      .from("scheduled_posts")
      .update({ status: "failed", last_error: stuckMsg })
      .eq("status", "posting")
      .lt("ig_container_created_at", stuckCutoff)
      .select("id, user_id, provider, group_id, title");

    for (const p of stuck ?? []) {
      if (p.group_id) {
        await checkAndNotifyGroup(p.group_id, p.user_id, p.title ?? "Untitled");
      } else {
        const info = await getNotificationInfo(p.user_id);
        if (info?.notifyFailed) await sendPostFailedEmail(info.email, p.title ?? "Untitled", p.provider || "youtube", stuckMsg);
      }
    }
  }

  // ── Process ig_processing posts first (YouTube Shorts + Instagram + TikTok + Bluesky) ─
  const igProcessingResults: any[] = [];
  {
    const { data: igPosts, error: igErr } = await supabaseAdmin
      .from("scheduled_posts")
      .select("id, user_id, team_id, upload_id, provider, ig_container_id, ig_container_created_at, instagram_settings, youtube_settings, bluesky_settings, group_id, title, description, platform_account_id")
      .eq("status", "ig_processing")
      .in("provider", ["instagram", "tiktok", "youtube", "bluesky"])
      // Oldest first (a row with no start time counts as oldest), so no row waits behind newer ones.
      .order("ig_container_created_at", { ascending: true, nullsFirst: true })
      .order("id", { ascending: true })
      .limit(5);

    if (!igErr && igPosts && igPosts.length > 0) {
      for (let igIndex = 0; igIndex < igPosts.length; igIndex++) {
        if (timeUp()) {
          stoppedEarly = true;
          left += igPosts.length - igIndex;
          break;
        }
        const igPost = igPosts[igIndex];
        try {
          const isTikTok = igPost.provider === "tiktok";

          if (!igPost.ig_container_id) {
            throw new Error("Missing publish/container ID");
          }

          // ── YouTube Shorts processing check ─────────────────────────
          if (igPost.provider === "youtube") {
            const { data: ytAcct } = await supabaseAdmin
              .from("platform_accounts")
              .select("id, refresh_token, team_id, user_id")
              .eq("id", igPost.platform_account_id)
              .maybeSingle();
            if (ytAcct && !sameOwner(igPost, ytAcct)) throw new Error(ACCOUNT_NOT_IN_TEAM_MESSAGE);

            if (!ytAcct?.refresh_token) {
              throw new Error("YouTube account not found or missing refresh token. Please reconnect.");
            }

            const auth = await getYouTubeOAuthClient({ refreshToken: ytAcct.refresh_token });
            const youtube = getYouTubeApi(auth);

            const videoResp = await youtube.videos.list({
              part: ["status", "processingDetails"],
              id: [igPost.ig_container_id],
            });

            const video = videoResp.data.items?.[0];

            if (!video) {
              // Video not found — likely deleted or rejected by YouTube
              throw new Error("YouTube video not found after upload. It may have been rejected.");
            }

            const processingStatus = video.processingDetails?.processingStatus;
            const privacyStatus = video.status?.privacyStatus;

            if (processingStatus === "succeeded") {
              // Not parked if the save fails: the next run re-checks YouTube and saves it then.
              if (!(await savePosted(igPost.id, {
                status: "posted",
                posted_at: new Date().toISOString(),
                platform_post_id: igPost.ig_container_id,
                last_error: null,
              }, null))) continue;
              igProcessingResults.push({ id: igPost.id, ok: true, privacyStatus });

              if (igPost.group_id) {
                await checkAndNotifyGroup(igPost.group_id, igPost.user_id, igPost.title ?? "Untitled");
              } else {
                const info = await getNotificationInfo(igPost.user_id);
                if (info?.notifySuccess) await sendPostSuccessEmail(info.email, igPost.title ?? "Untitled", ["youtube"]);
              }

              if (igPost.upload_id) {
                const { data: ytUpload } = await supabaseAdmin.from("uploads").select("bucket, file_path, storage_path, path, object_path").eq("id", igPost.upload_id).maybeSingle();
                if (ytUpload) {
                  const ytProbed = pickFirstNonEmpty(ytUpload, ["file_path", "storage_path", "path", "object_path"]);
                  if (ytProbed.value) await checkAndMaybeDeleteFile(igPost.upload_id, ytUpload.bucket?.trim() || DEFAULT_BUCKET, ytProbed.value);
                }
              }
            } else if (processingStatus === "failed") {
              const errMsg = `YouTube processing failed: ${video.processingDetails?.processingFailureReason ?? "unknown reason"}`;
              await supabaseAdmin.from("scheduled_posts").update({ status: "failed", last_error: errMsg }).eq("id", igPost.id);
              igProcessingResults.push({ id: igPost.id, ok: false, error: errMsg });

              if (igPost.group_id) {
                await checkAndNotifyGroup(igPost.group_id, igPost.user_id, igPost.title ?? "Untitled");
              } else {
                const info = await getNotificationInfo(igPost.user_id);
                if (info?.notifyFailed) await sendPostFailedEmail(info.email, igPost.title ?? "Untitled", "youtube", errMsg);
              }
            } else {
              // Still processing — check 15-minute timeout
              const createdAt = igPost.ig_container_created_at ? new Date(igPost.ig_container_created_at).getTime() : 0;
              if (createdAt < Date.now() - 15 * 60 * 1000) {
                const timeoutMsg = "YouTube Short processing timed out — please check YouTube Studio";
                await supabaseAdmin.from("scheduled_posts").update({ status: "failed", last_error: timeoutMsg }).eq("id", igPost.id);
                igProcessingResults.push({ id: igPost.id, ok: false, error: timeoutMsg });

                if (igPost.group_id) {
                  await checkAndNotifyGroup(igPost.group_id, igPost.user_id, igPost.title ?? "Untitled");
                } else {
                  const info = await getNotificationInfo(igPost.user_id);
                  if (info?.notifyFailed) await sendPostFailedEmail(info.email, igPost.title ?? "Untitled", "youtube", timeoutMsg);
                }
              }
              // else: still within window, next cron tick will check again
            }
            continue;
          }

          // ── Bluesky video job check ─────────────────────────────────
          if (igPost.provider === "bluesky") {
            const job = await checkBlueskyVideoJob(igPost.ig_container_id);

            if (job.status === "processing") {
              // Long videos can take a while to transcode, so allow 30 minutes
              const createdAt = igPost.ig_container_created_at ? new Date(igPost.ig_container_created_at).getTime() : 0;
              if (createdAt < Date.now() - 30 * 60 * 1000) {
                throw new Error("Bluesky video processing timed out — please retry");
              }
              continue; // still within window, next tick will check again
            }
            if (job.status === "failed") throw new Error(job.error);

            const { data: bsAcct } = await supabaseAdmin
              .from("platform_accounts")
              .select("id, access_token, refresh_token, platform_user_id, team_id, user_id")
              .eq("id", igPost.platform_account_id)
              .maybeSingle();
            if (bsAcct && !sameOwner(igPost, bsAcct)) throw new Error(ACCOUNT_NOT_IN_TEAM_MESSAGE);
            if (!bsAcct?.access_token || !bsAcct?.platform_user_id) {
              throw new Error("Bluesky account not configured. Please reconnect your Bluesky account.");
            }

            const bskySettings = (igPost.bluesky_settings ?? {}) as any;
            const bskyResult = await publishBlueskyVideoPost({
              did: bsAcct.platform_user_id,
              accessJwt: bsAcct.access_token,
              refreshJwt: bsAcct.refresh_token || bsAcct.access_token,
              blob: job.blob,
              caption: bskySettings.description_override || `${igPost.title ?? ""}\n\n${igPost.description ?? ""}`.trim(),
              ...blueskyExtras(bskySettings),
            });
            await saveBlueskyTokens(bsAcct, bskyResult);

            // Parked if the save fails: left in ig_processing, the next run would publish it again.
            if (!(await savePosted(igPost.id, {
              status: "posted", posted_at: new Date().toISOString(),
              platform_post_id: bskyResult.uri, last_error: null,
            }, { fromStatus: "ig_processing" }))) continue;
            igProcessingResults.push({ id: igPost.id, ok: true, platformPostId: bskyResult.uri });

            if (igPost.group_id) {
              await checkAndNotifyGroup(igPost.group_id, igPost.user_id, igPost.title ?? "Untitled");
            } else {
              const info = await getNotificationInfo(igPost.user_id);
              if (info?.notifySuccess) await sendPostSuccessEmail(info.email, igPost.title ?? "Untitled", ["bluesky"]);
            }
            if (igPost.upload_id) {
              const { data: bsUpload } = await supabaseAdmin.from("uploads").select("bucket, file_path, storage_path, path, object_path").eq("id", igPost.upload_id).maybeSingle();
              if (bsUpload) {
                const bsProbed = pickFirstNonEmpty(bsUpload, ["file_path", "storage_path", "path", "object_path"]);
                if (bsProbed.value) await checkAndMaybeDeleteFile(igPost.upload_id, bsUpload.bucket?.trim() || DEFAULT_BUCKET, bsProbed.value);
              }
            }
            continue;
          }

          // ── TikTok async publish check ──────────────────────────────
          if (isTikTok) {
            const { data: ttAcct } = await supabaseAdmin
              .from("platform_accounts")
              .select("id, access_token, refresh_token, expiry, team_id, user_id")
              .eq("id", igPost.platform_account_id)
              .maybeSingle();
            // Before the token refresh and its write-back: never touch another team's tokens.
            if (ttAcct && !sameOwner(igPost, ttAcct)) throw new Error(ACCOUNT_NOT_IN_TEAM_MESSAGE);

            if (!ttAcct?.refresh_token) {
              throw new Error("TikTok account not found or missing refresh token. Please reconnect.");
            }

            const tokens = await getTikTokAccessToken({
              refreshToken: ttAcct.refresh_token,
              accessToken: ttAcct.access_token,
              expiresAt: ttAcct.expiry,
            });
            await supabaseAdmin
              .from("platform_accounts")
              .update({ access_token: tokens.accessToken, refresh_token: tokens.refreshToken, expiry: tokens.expiresAt.toISOString() })
              .eq("id", ttAcct.id);

            const ttResult = await checkTikTokPublishStatus(igPost.ig_container_id, tokens.accessToken);

            if (ttResult.status === "posted") {
              // Not parked if the save fails: the next run re-checks TikTok and saves it then.
              if (!(await savePosted(igPost.id, {
                status: "posted", posted_at: new Date().toISOString(),
                platform_post_id: igPost.ig_container_id, last_error: null,
              }, null))) continue;
              igProcessingResults.push({ id: igPost.id, ok: true });
              if (igPost.group_id) {
                await checkAndNotifyGroup(igPost.group_id, igPost.user_id, igPost.title ?? "Untitled");
              } else {
                const info = await getNotificationInfo(igPost.user_id);
                if (info?.notifySuccess) await sendPostSuccessEmail(info.email, igPost.title ?? "Untitled", ["tiktok"]);
              }
              if (igPost.upload_id) {
                const { data: ttUpload } = await supabaseAdmin.from("uploads").select("bucket, file_path, storage_path, path, object_path").eq("id", igPost.upload_id).maybeSingle();
                if (ttUpload) {
                  const ttProbed = pickFirstNonEmpty(ttUpload, ["file_path", "storage_path", "path", "object_path"]);
                  if (ttProbed.value) await checkAndMaybeDeleteFile(igPost.upload_id, ttUpload.bucket?.trim() || DEFAULT_BUCKET, ttProbed.value);
                }
              }
            } else if (ttResult.status === "failed") {
              const errMsg = `TikTok publish failed: ${ttResult.failReason}`;
              await supabaseAdmin.from("scheduled_posts").update({ status: "failed", last_error: errMsg }).eq("id", igPost.id);
              igProcessingResults.push({ id: igPost.id, ok: false, error: errMsg });
              if (igPost.group_id) {
                await checkAndNotifyGroup(igPost.group_id, igPost.user_id, igPost.title ?? "Untitled");
              } else {
                const info = await getNotificationInfo(igPost.user_id);
                if (info?.notifyFailed) await sendPostFailedEmail(info.email, igPost.title ?? "Untitled", "tiktok", errMsg);
              }
            } else {
              // Still processing — check timeout (15 min)
              const createdAt = igPost.ig_container_created_at ? new Date(igPost.ig_container_created_at).getTime() : 0;
              if (createdAt < Date.now() - 15 * 60 * 1000) {
                const timeoutMsg = "TikTok processing timed out — please retry";
                await supabaseAdmin.from("scheduled_posts").update({ status: "failed", last_error: timeoutMsg }).eq("id", igPost.id);
                igProcessingResults.push({ id: igPost.id, ok: false, error: timeoutMsg });
                if (igPost.group_id) {
                  await checkAndNotifyGroup(igPost.group_id, igPost.user_id, igPost.title ?? "Untitled");
                } else {
                  const info = await getNotificationInfo(igPost.user_id);
                  if (info?.notifyFailed) await sendPostFailedEmail(info.email, igPost.title ?? "Untitled", "tiktok", timeoutMsg);
                }
              }
              // else: still within window, next tick will check again
            }
            continue;
          }

          // Load platform account — prefer platform_account_id, fall back to team+provider
          const igAcctQ = supabaseAdmin
            .from("platform_accounts")
            .select("id, access_token, ig_user_id, team_id, user_id");
          const { data: acct } = igPost.platform_account_id
            ? await igAcctQ.eq("id", igPost.platform_account_id).maybeSingle()
            : await igAcctQ.eq("team_id", igPost.team_id).eq("provider", "instagram").maybeSingle();
          if (acct && !sameOwner(igPost, acct)) throw new Error(ACCOUNT_NOT_IN_TEAM_MESSAGE);

          if (!acct?.access_token || !acct?.ig_user_id) {
            throw new Error("Missing Instagram account or container ID");
          }

          // Check + publish via Instagram
          let result: { status: "processing" | "posted" | "error"; mediaId?: string; permalink?: string; error?: string };

          {
            const r = await checkAndPublishInstagramContainer({
              containerId: igPost.ig_container_id,
              igUserId: acct.ig_user_id,
              accessToken: acct.access_token,
            });
            result = { status: r.status, mediaId: r.instagramMediaId, permalink: r.permalink, error: r.error };
          }

          if (result.status === "posted") {
            // Parked if the save fails: a published container never reads FINISHED again, so
            // left in ig_processing it would time out as failed and invite a Retry.
            if (!(await savePosted(igPost.id, {
              status: "posted",
              posted_at: new Date().toISOString(),
              // The permalink is what the Posted page links to; the numeric media ID stays in
              // platform_media_id, which the metrics and comments fetchers read first.
              platform_post_id: result.permalink || result.mediaId || null,
              platform_media_id: result.mediaId || null,
              last_error: null,
            }, { fromStatus: "ig_processing" }))) continue;
            igProcessingResults.push({ id: igPost.id, ok: true, platformPostId: result.mediaId });

            // Notify
            if (igPost.group_id) {
              await checkAndNotifyGroup(igPost.group_id, igPost.user_id, igPost.title ?? "Untitled");
            } else {
              const info = await getNotificationInfo(igPost.user_id);
              if (info?.notifySuccess) {
                await sendPostSuccessEmail(info.email, igPost.title ?? "Untitled", [igPost.provider || "instagram"]);
              }
            }

            // Delete source file if all group posts are now posted (or solo post)
            if (igPost.upload_id) {
              const { data: igUpload } = await supabaseAdmin
                .from("uploads")
                .select("bucket, file_path, storage_path, path, object_path")
                .eq("id", igPost.upload_id)
                .maybeSingle();
              if (igUpload) {
                const igProbed = pickFirstNonEmpty(igUpload, ["file_path", "storage_path", "path", "object_path"]);
                if (igProbed.value) {
                  const igBucket = igUpload.bucket?.trim() || DEFAULT_BUCKET;
                  await checkAndMaybeDeleteFile(igPost.upload_id, igBucket, igProbed.value);
                }
              }
            }
          } else if (result.status === "error") {
            await supabaseAdmin
              .from("scheduled_posts")
              .update({ status: "failed", last_error: result.error })
              .eq("id", igPost.id);
            igProcessingResults.push({ id: igPost.id, ok: false, error: result.error });

            // Notify
            if (igPost.group_id) {
              await checkAndNotifyGroup(igPost.group_id, igPost.user_id, igPost.title ?? "Untitled");
            } else {
              const info = await getNotificationInfo(igPost.user_id);
              if (info?.notifyFailed) {
                await sendPostFailedEmail(info.email, igPost.title ?? "Untitled", igPost.provider || "instagram", result.error || "Unknown error");
              }
            }
          } else {
            // Still processing — check timeout (10 min)
            const createdAt = igPost.ig_container_created_at ? new Date(igPost.ig_container_created_at).getTime() : 0;
            const tenMinAgo = Date.now() - 10 * 60 * 1000;
            if (createdAt < tenMinAgo) {
              const timeoutMsg = "Instagram processing timed out";
              await supabaseAdmin
                .from("scheduled_posts")
                .update({ status: "failed", last_error: timeoutMsg })
                .eq("id", igPost.id);
              igProcessingResults.push({ id: igPost.id, ok: false, error: timeoutMsg });

              // Notify
              if (igPost.group_id) {
                await checkAndNotifyGroup(igPost.group_id, igPost.user_id, igPost.title ?? "Untitled");
              } else {
                const info = await getNotificationInfo(igPost.user_id);
                if (info?.notifyFailed) {
                  await sendPostFailedEmail(info.email, igPost.title ?? "Untitled", igPost.provider || "instagram", timeoutMsg);
                }
              }
            }
            // else: do nothing, next cron tick will retry
          }
        } catch (e: any) {
          await supabaseAdmin
            .from("scheduled_posts")
            .update({ status: "failed", last_error: e?.message || "Unknown error" })
            .eq("id", igPost.id);
          igProcessingResults.push({ id: igPost.id, ok: false, error: e?.message });

          // Notify
          if (igPost.group_id) {
            await checkAndNotifyGroup(igPost.group_id, igPost.user_id, igPost.title ?? "Untitled");
          } else {
            const info = await getNotificationInfo(igPost.user_id);
            if (info?.notifyFailed) {
              await sendPostFailedEmail(info.email, igPost.title ?? "Untitled", igPost.provider || "instagram", e?.message || "Unknown error");
            }
          }
        }
      }
    }
  }

  const statuses = retryFailed ? ["scheduled", "failed"] : ["scheduled"];

  // Posts whose AI Clips video is still rendering can't go out yet; leave them out of the batch
  // so a team with many of them can't hold up everyone else's due posts.
  const { data: renderingUploads } = await supabaseAdmin
    .from("uploads")
    .select("id")
    .eq("render_status", "rendering")
    .limit(500);
  const renderingIds = (renderingUploads ?? []).map((u: { id: string }) => u.id);

  // Pull due posts (or a single post)
  let query = supabaseAdmin
    .from("scheduled_posts")
    .select("*")
    .in("status", statuses)
    .lte("scheduled_for", nowIso);
  if (renderingIds.length > 0) query = query.not("upload_id", "in", `(${renderingIds.join(",")})`);
  query = query
    .order("scheduled_for", { ascending: true })
    .limit(MAX_BATCH * 4); // headroom for posts whose render finishes or fails mid-run

  if (postId) {
    query = supabaseAdmin
      .from("scheduled_posts")
      .select("*")
      .eq("id", postId)
      .limit(1);
  }

  const { data: duePosts, error } = await query;

  if (error) {
    return NextResponse.json(
      { ok: false, error: error.message, processed: 0, results: [] },
      { status: 500 }
    );
  }

  const budgetReport = () => (stoppedEarly ? { stopped_early: true, left } : {});

  if (!duePosts || duePosts.length === 0) {
    return NextResponse.json({ ok: true, processed: 0, results: [], ...budgetReport() });
  }

  const results: any[] = [];

  let claimedCount = 0;

  for (let dueIndex = 0; dueIndex < duePosts.length; dueIndex++) {
    if (claimedCount >= MAX_BATCH) break;
    // Before any claim: past the deadline, the rest stay as they are for the next run.
    if (timeUp()) {
      stoppedEarly = true;
      left += duePosts.length - dueIndex;
      break;
    }
    const post = duePosts[dueIndex];
    const debugOut: any = debug ? { post: { ...post } } : undefined;

    // AI Clips can schedule a post before its captioned video exists. Wait for the render;
    // never publish an uncaptioned or missing file.
    if (post.upload_id && (post as any).post_type !== "text") {
      const { data: up, error: upErr } = await supabaseAdmin
        .from("uploads")
        .select("render_status, render_started_at")
        .eq("id", post.upload_id)
        .maybeSingle();
      // Can't tell whether the captions are ready: wait for the next run rather than risk it
      if (upErr || renderGate(up) === "wait") {
        results.push({ id: post.id, ok: true, skipped: true, reason: "waiting_for_render" });
        continue;
      }
    }

    try {
      // Optional debug override: set upload_id on this post
      if (setUploadId && post.id) {
        await supabaseAdmin
          .from("scheduled_posts")
          .update({ upload_id: setUploadId })
          .eq("id", post.id);

        post.upload_id = setUploadId;
        if (debugOut) debugOut.post.upload_id = setUploadId;
      }

      // ✅ Concurrency-safe claim
      // Only claim if status is in the allowed set (scheduled, and failed if retryFailed)
      const claimStatuses = retryFailed ? ["scheduled", "failed"] : ["scheduled"];

      const { data: claimedRows, error: claimErr } = await supabaseAdmin
        .from("scheduled_posts")
        .update({ status: "posting", last_error: null, ig_container_created_at: new Date().toISOString() })
        .eq("id", post.id)
        .in("status", claimStatuses)
        .select("id");

      if (claimErr) {
        throw new Error(`Failed to claim post: ${claimErr.message}`);
      }

      // If 0 rows returned, someone else already claimed it or it is not eligible anymore
      if (!claimedRows || claimedRows.length === 0) {
        results.push({
          id: post.id,
          ok: true,
          skipped: true,
          reason: "Already claimed or not eligible",
          ...(debugOut ? { debug: debugOut } : {}),
        });
        continue;
      }

      claimedCount++;

      // A render that failed or hung fails the post, through the normal failure path below.
      if (post.upload_id && (post as any).post_type !== "text") {
        const { data: up } = await supabaseAdmin
          .from("uploads")
          .select("render_status, render_started_at")
          .eq("id", post.upload_id)
          .maybeSingle();
        if (renderGate(up) === "fail") throw new Error(RENDER_FAILED_MESSAGE);
      }

      const isTextPost = (post as any).post_type === "text";
      const textContent = (post as any).text_post_content as any;

      let bucket: string = DEFAULT_BUCKET;
      let storagePath: string = "";
      let fileSize: number | null = null;

      if (!isTextPost) {
        // Load upload row (probe schema)
        const { data: uploadBase, error: uploadBaseErr } = await supabaseAdmin
          .from("uploads")
          .select("*")
          .eq("id", post.upload_id)
          .maybeSingle();

        if (debugOut) {
          debugOut.uploadBaseExists = !!uploadBase;
          debugOut.uploadBaseError = uploadBaseErr?.message || null;
        }

        if (uploadBaseErr || !uploadBase) {
          throw new Error(`Upload row not found for upload_id=${post.upload_id}`);
        }

        const probed = pickFirstNonEmpty(uploadBase, [
          "file_path",
          "storage_path",
          "path",
          "object_path",
        ]);

        if (debugOut) debugOut.pathColumn = probed.key;

        if (!probed.value) {
          throw new Error("Upload row exists but storage path is missing");
        }

        bucket =
          typeof uploadBase.bucket === "string" && uploadBase.bucket.trim()
            ? uploadBase.bucket.trim()
            : DEFAULT_BUCKET;

        storagePath = probed.value;
        fileSize = Number(uploadBase.file_size) || null;
      } else {
        // Text posts need content body
        if (!textContent?.body) {
          throw new Error("Text post is missing content body");
        }
        if (debugOut) debugOut.isTextPost = true;
      }

      const provider = post.provider || "youtube";

      // Load platform account — prefer platform_account_id, fall back to team+provider for legacy posts
      const acctQ = supabaseAdmin
        .from("platform_accounts")
        .select("id, refresh_token, access_token, expiry, platform_user_id, page_id, page_access_token, ig_user_id, team_id, user_id");
      let acct: any = null;
      let acctErr: { message: string } | null = null;
      if (post.platform_account_id) {
        ({ data: acct, error: acctErr } = await acctQ.eq("id", post.platform_account_id).maybeSingle());
      } else {
        // No account on the post: only safe when the team has exactly one account for this
        // platform. With several, guessing could post to the wrong account, so fail instead.
        const { data: rows, error } = await acctQ.eq("team_id", post.team_id).eq("provider", provider).limit(2);
        acctErr = error;
        if (rows && rows.length > 1) {
          throw new Error(`Several ${provider} accounts are connected and this post doesn't say which one to use. Edit the post and choose an account.`);
        }
        acct = rows?.[0] ?? null;
      }
      if (acct && !sameOwner(post, acct)) throw new Error(ACCOUNT_NOT_IN_TEAM_MESSAGE);

      if (acctErr) {
        throw new Error(`Failed to load ${provider} account: ${acctErr.message}`);
      }

      // Text posts on Threads/Bluesky use access_token; others need refresh_token
      const needsRefreshToken = !isTextPost || provider !== "bluesky";
      if (needsRefreshToken && !acct?.refresh_token) {
        throw new Error(
          `${provider} not connected for scheduled_posts.user_id=${post.user_id}`
        );
      }
      if (!acct) {
        throw new Error(`${provider} account not found for user_id=${post.user_id}`);
      }

      let platformPostId: string | null = null;

      // ── Text post execution ──────────────────────────────────────────────────
      if (isTextPost) {
        const TEXT_POST_PLATFORMS = ["linkedin", "facebook", "bluesky", "x"];
        if (!TEXT_POST_PLATFORMS.includes(provider)) {
          throw new Error(`${provider} does not support text-only posts`);
        }

        const hashtags = (textContent.hashtags || []) as string[];
        const baseText = textContent.body as string;
        const fullText = hashtags.length > 0
          ? `${baseText}\n\n${hashtags.map((t: string) => `#${t}`).join(" ")}`
          : baseText;

        if (provider === "linkedin") {
          if (!acct.access_token || !acct.platform_user_id) {
            throw new Error("LinkedIn account not configured. Please reconnect your LinkedIn account.");
          }
          const liSettings = (post.linkedin_settings ?? {}) as any;
          const li = await postTextToLinkedIn({
            accessToken: acct.access_token,
            personUrn: `urn:li:person:${acct.platform_user_id}`,
            text: fullText.slice(0, 3000),
            visibility: linkedinExtras(liSettings).visibility,
            isReshareDisabledByAuthor: linkedinExtras(liSettings).isReshareDisabledByAuthor,
            linkUrl: textContent.link_url,
            linkTitle: textContent.link_title,
            linkDescription: textContent.link_description,
          });
          platformPostId = li.linkedinPostId;

        } else if (provider === "facebook") {
          if (!acct.page_id || !acct.page_access_token) {
            throw new Error("Facebook Page not configured. Please reconnect your Facebook account.");
          }
          const fb = await postTextToFacebook({
            pageId: acct.page_id,
            pageAccessToken: acct.page_access_token,
            message: fullText.slice(0, 63206),
            linkUrl: textContent.link_url,
          });
          platformPostId = fb.facebookPostId;

        } else if (provider === "bluesky") {
          if (!acct.access_token || !acct.platform_user_id) {
            throw new Error("Bluesky account not configured. Please reconnect your Bluesky account.");
          }
          const bskyResult = await postTextToBluesky({
            did: acct.platform_user_id,
            accessJwt: acct.access_token,
            refreshJwt: acct.refresh_token || acct.access_token,
            text: fullText,
            linkCard: textContent.link_url
              ? {
                  uri: textContent.link_url,
                  title: textContent.link_title || "",
                  description: textContent.link_description || "",
                  thumbUrl: textContent.link_image || undefined,
                }
              : undefined,
          });
          // Persist refreshed tokens
          if (
            bskyResult.accessJwt !== acct.access_token ||
            bskyResult.refreshJwt !== (acct.refresh_token || acct.access_token)
          ) {
            await supabaseAdmin.from("platform_accounts").update({
              access_token: bskyResult.accessJwt,
              refresh_token: bskyResult.refreshJwt,
              updated_at: new Date().toISOString(),
            }).eq("id", acct.id);
          }
          platformPostId = bskyResult.uri;

        } else if (provider === "x") {
          if (!acct.access_token || !acct.refresh_token) {
            throw new Error("X account not configured. Please reconnect your X account.");
          }
          const xSettings = ((post as any).x_settings ?? {}) as any;
          const xResult = await postTextToX({
            userId: post.user_id,
            platformAccountId: acct.id,
            refreshToken: acct.refresh_token,
            accessToken: acct.access_token,
            expiresAt: acct.expiry || null,
            text: fullText.slice(0, 280),
            postFields: xExtras(xSettings),
          });
          platformPostId = xResult.tweetId;
        }

        // Mark posted and notify — shared path below handles this
        // (fall through to the "Mark posted" block)

      } else if (provider === "tiktok") {
        // Fetch tiktok_settings separately to avoid breaking the main query if column doesn't exist
        let ttSettings: any = {};
        try {
          const { data: ttRow } = await supabaseAdmin
            .from("scheduled_posts")
            .select("tiktok_settings")
            .eq("id", post.id)
            .maybeSingle();
          ttSettings = ttRow?.tiktok_settings || {};
        } catch {}

        // TikTok has a single caption field (no separate title), so compose it from
        // title + description (honoring per-platform overrides). Without this, posts
        // would show only the title and drop the user's caption + hashtags entirely.
        // Also treat the legacy "Untitled Clip" placeholder as empty so rows created
        // before the create-route fix don't get the placeholder prepended.
        const rawTitle = ttSettings.title_override || post.title || "";
        const ttTitle = rawTitle === "Untitled Clip" ? "" : rawTitle;
        const ttDescription = ttSettings.description_override ?? post.description ?? "";
        const ttCaption = [ttTitle, ttDescription]
          .map((s) => (s || "").trim())
          .filter(Boolean)
          .join("\n\n") || "Clip Scheduler Upload";

        const tt = await uploadSupabaseVideoToTikTok({
          userId: post.user_id,
          platformAccountId: acct.id,
          refreshToken: acct.refresh_token,
          accessToken: acct.access_token,
          expiresAt: acct.expiry,
          bucket,
          storagePath,
          title: ttCaption,
          privacyLevel: ttSettings.privacy_level || "SELF_ONLY",
          allowComments: ttSettings.allow_comments ?? false,
          allowDuet: ttSettings.allow_duet ?? false,
          allowStitch: ttSettings.allow_stitch ?? false,
          brandOrganicToggle: ttSettings.brand_organic_toggle ?? false,
          brandContentToggle: ttSettings.brand_content_toggle ?? false,
          extraPostInfo: tiktokPostInfoExtras(ttSettings),
        });
        // TikTok processes asynchronously — store publish_id and poll on next worker ticks
        await supabaseAdmin.from("scheduled_posts").update({
          status: "ig_processing",
          ig_container_id: tt.publishId,
          ig_container_created_at: new Date().toISOString(),
          last_error: null,
        }).eq("id", post.id);
        results.push({ id: post.id, ok: true, status: "ig_processing", publishId: tt.publishId });
        continue;
      } else if (provider === "facebook") {
        if (!acct.page_id || !acct.page_access_token) {
          throw new Error("Facebook Page not configured. Please reconnect your Facebook account.");
        }

        const fbSettings = (post.facebook_settings ?? {}) as any;

        const fbArgs: any = {
          userId: post.user_id,
          platformAccountId: acct.id,
          pageId: acct.page_id,
          pageAccessToken: acct.page_access_token,
          bucket,
          storagePath,
          title: fbSettings.title_override || post.title || "Clip Scheduler Upload",
          description: fbSettings.description_override ?? post.description ?? "",
        };

        if (post.thumbnail_path) {
          fbArgs.thumbnailBucket = bucket;
          fbArgs.thumbnailPath = post.thumbnail_path;
        }

        const fb = await uploadSupabaseVideoToFacebook(fbArgs);
        platformPostId = fb.facebookVideoId;
      } else if (provider === "instagram") {
        if (!acct.ig_user_id || !acct.access_token) {
          throw new Error("Instagram account not configured. Please reconnect your Instagram account.");
        }

        // Determine media type from instagram_settings
        const igSettings = post.instagram_settings as any;
        const igType = igSettings?.ig_type || "reel";
        const mediaType = igType === "story" ? "STORIES" as const : "REELS" as const;

        // A cover frame picked for this post wins over the thumbnail (usually auto-extracted).
        const igSendThumbnail = Boolean(post.thumbnail_path) && !hasCoverFrame(igSettings);

        // Create container only — next cron tick will poll and publish
        const igContainerArgs: any = {
          igUserId: acct.ig_user_id,
          accessToken: acct.access_token,
          bucket,
          storagePath,
          caption: `${post.title ?? ""}\n\n${post.description ?? ""}`.trim(),
          mediaType,
          extraParams: instagramContainerExtras(igSettings, mediaType, igSendThumbnail),
        };

        if (igSendThumbnail) {
          igContainerArgs.thumbnailBucket = bucket;
          igContainerArgs.thumbnailPath = post.thumbnail_path;
        }

        const { containerId } = await createInstagramContainer(igContainerArgs);

        await supabaseAdmin
          .from("scheduled_posts")
          .update({
            status: "ig_processing",
            ig_container_id: containerId,
            ig_container_created_at: new Date().toISOString(),
            last_error: null,
          })
          .eq("id", post.id);

        results.push({ id: post.id, ok: true, igProcessing: true, containerId });
        continue; // Skip the "mark posted" step below
      } else if (provider === "bluesky") {
        if (!acct.access_token || !acct.platform_user_id) {
          throw new Error("Bluesky account not configured. Please reconnect your Bluesky account.");
        }

        // Small videos (or old uploads with no recorded size) post directly in this run, as before
        if (fileSize === null || fileSize <= BLUESKY_DIRECT_UPLOAD_MAX_BYTES) {
          const bskySettings = (post.bluesky_settings ?? {}) as any;
          const bskyResult = await uploadToBluesky({
            did: acct.platform_user_id,
            handle: acct.platform_user_id,
            accessJwt: acct.access_token,
            refreshJwt: acct.refresh_token || acct.access_token,
            bucket,
            storagePath,
            caption: bskySettings.description_override || `${post.title ?? ""}\n\n${post.description ?? ""}`.trim(),
            ...blueskyExtras(bskySettings),
          });
          await saveBlueskyTokens(acct, bskyResult);
          platformPostId = bskyResult.uri;
        } else {
          // Larger videos go to Bluesky's video service — a later run publishes once it's processed
          const bskyJob = await startBlueskyVideoJob({
            did: acct.platform_user_id,
            accessJwt: acct.access_token,
            refreshJwt: acct.refresh_token || acct.access_token,
            bucket,
            storagePath,
          });
          await saveBlueskyTokens(acct, bskyJob);

          await supabaseAdmin
            .from("scheduled_posts")
            .update({
              status: "ig_processing",
              ig_container_id: bskyJob.jobId,
              ig_container_created_at: new Date().toISOString(),
              last_error: null,
            })
            .eq("id", post.id);

          results.push({ id: post.id, ok: true, status: "bsky_processing", jobId: bskyJob.jobId });
          continue; // Skip the "mark posted" step below
        }
      } else if (provider === "linkedin") {
        if (!acct.access_token || !acct.platform_user_id) {
          throw new Error("LinkedIn account not configured. Please reconnect your LinkedIn account.");
        }

        const liSettings = (post.linkedin_settings ?? {}) as any;
        const liArgs: any = {
          userId: post.user_id,
          platformAccountId: acct.id,
          accessToken: acct.access_token,
          personUrn: `urn:li:person:${acct.platform_user_id}`,
          bucket,
          storagePath,
          title: liSettings.title_override || post.title || "Clip Scheduler Upload",
          description: liSettings.description_override ?? post.description ?? "",
          ...linkedinExtras(liSettings),
        };

        if (post.thumbnail_path) {
          liArgs.thumbnailBucket = bucket;
          liArgs.thumbnailPath = post.thumbnail_path;
        }

        const li = await uploadSupabaseVideoToLinkedIn(liArgs);
        platformPostId = li.linkedinPostId;
      } else if (provider === "x") {
        if (!acct.access_token || !acct.refresh_token) {
          throw new Error("X account not configured. Please reconnect your X account.");
        }

        const xSettings = ((post as any).x_settings ?? {}) as any;
        const rawText = xSettings.description_override
          || `${post.title ?? ""}\n\n${post.description ?? ""}`.trim();
        const tweetText = rawText.slice(0, 280);

        const xResult = await uploadVideoToX({
          userId: post.user_id,
          platformAccountId: acct.id,
          accessToken: acct.access_token,
          refreshToken: acct.refresh_token,
          expiresAt: acct.expiry,
          bucket,
          storagePath,
          tweetText,
          postFields: xExtras(xSettings),
        });

        platformPostId = xResult.tweetId;
      } else if (provider === "pinterest") {
        if (!acct.access_token) {
          throw new Error("Pinterest account not configured. Please reconnect your Pinterest account.");
        }
        const ptSettings = ((post as any).pinterest_settings ?? {}) as any;
        const boardId = ptSettings.board_id;
        if (!boardId) throw new Error("No Pinterest board selected for this post.");
        // The thumbnail becomes the video's cover, unless a cover frame was picked for this post.
        const ptCoverUrl = post.thumbnail_path && !hasCoverFrame(ptSettings)
          ? await pinterestCoverUrl(bucket, post.thumbnail_path)
          : undefined;
        const pt = await uploadToPinterest({
          accessToken: acct.access_token,
          bucket,
          storagePath,
          title: post.title ?? "Clip Dash Upload",
          description: ptSettings.description_override ?? post.description ?? "",
          boardId,
          extras: pinterestExtras(ptSettings),
          coverImageUrl: ptCoverUrl,
        });
        platformPostId = pt.platform_post_id;
      } else if (provider === "snapchat") {
        if (!acct.access_token || !acct.platform_user_id) {
          throw new Error("Snapchat account not configured.");
        }
        const scSettings = ((post as any).snapchat_settings ?? {}) as any;
        const sc = await uploadToSnapchat({
          accessToken: acct.access_token,
          snapchatUserId: acct.platform_user_id,
          bucket,
          storagePath,
          caption: `${post.title ?? ""}\n\n${post.description ?? ""}`.trim(),
          postType: scSettings.post_type || "spotlight",
        });
        platformPostId = sc.platform_post_id;
      } else {
        // YouTube (default)
        const yts = (post.youtube_settings ?? {}) as any;
        const ytArgs: any = {
          userId: post.user_id,
          platformAccountId: acct.id,
          refreshToken: acct.refresh_token,
          bucket,
          storagePath,
          title: post.title ?? "Clip Scheduler Upload",
          description: post.description ?? "",
          privacyStatus: (["private", "unlisted", "public"].includes(post.privacy_status ?? "")
            ? post.privacy_status
            : "private") as any,
          categoryId: CATEGORY_IDS[yts.category] || undefined,
          madeForKids: yts.made_for_kids ?? false,
          embeddable: yts.allow_embedding ?? true,
          notifySubscribers: yts.notify_subscribers ?? true,
          publicStatsViewable: yts.public_stats_viewable ?? true,
        };

        const ytExtras = youtubeExtras(yts);
        ytArgs.extraSnippet = ytExtras.snippet;
        ytArgs.extraStatus = ytExtras.status;
        ytArgs.extraParts = ytExtras.extraParts;
        if (typeof yts.playlist_id === "string" && yts.playlist_id) ytArgs.playlistId = yts.playlist_id;

        if (post.thumbnail_path) {
          ytArgs.thumbnailBucket = bucket;
          ytArgs.thumbnailPath = post.thumbnail_path;
        }

        const yt = await uploadSupabaseVideoToYouTube(ytArgs);

        if (yts.is_short) {
          // Shorts go through YouTube's async processing pipeline — poll until live
          await supabaseAdmin.from("scheduled_posts").update({
            status: "ig_processing",
            ig_container_id: yt.youtubeVideoId,
            ig_container_created_at: new Date().toISOString(),
            last_error: null,
          }).eq("id", post.id);
          results.push({ id: post.id, ok: true, status: "yt_processing", youtubeVideoId: yt.youtubeVideoId });
          continue;
        }

        platformPostId = yt.youtubeVideoId;
      }

      // Mark posted
      const saved = await savePosted(post.id, {
        status: "posted",
        posted_at: new Date().toISOString(),
        platform_post_id: platformPostId,
        last_error: null,
      }, { fromStatus: "posting" });
      if (!saved) {
        results.push({ id: post.id, ok: true, platformPostId, statusSaved: false });
        continue;
      }

      // Email notification (awaited to ensure delivery before response)
      if (post.group_id) {
        await checkAndNotifyGroup(post.group_id, post.user_id, post.title ?? "Untitled");
      } else {
        const info = await getNotificationInfo(post.user_id);
        if (info?.notifySuccess) {
          await sendPostSuccessEmail(info.email, post.title ?? "Untitled", [provider]);
        }
      }

      // Delete source file once every post of the upload is posted — video posts only
      if (!isTextPost && storagePath) {
        await checkAndMaybeDeleteFile(post.upload_id, bucket, storagePath);
      }

      const okResult: any = {
        id: post.id,
        ok: true,
        platformPostId,
      };
      if (debugOut) okResult.debug = debugOut;

      results.push(okResult);
    } catch (e: any) {
      const message = e?.message || "Unknown error";

      await supabaseAdmin
        .from("scheduled_posts")
        .update({
          status: "failed",
          last_error: message,
        })
        .eq("id", post.id);

      // Email notification (awaited to ensure delivery before response)
      const provider = post.provider || "youtube";
      if (post.group_id) {
        await checkAndNotifyGroup(post.group_id, post.user_id, post.title ?? "Untitled");
      } else {
        const isReconnectError = message.includes("not connected") || message.includes("reconnect") || message.includes("expired");
        const info = await getNotificationInfo(post.user_id);
        if (info) {
          if (isReconnectError && info.notifyReconnect) {
            await sendReconnectEmailThrottled(info.email, provider, post.platform_account_id);
          } else if (info.notifyFailed) {
            await sendPostFailedEmail(info.email, post.title ?? "Untitled", provider, message);
          }
        }
      }

      const badResult: any = { id: post.id, ok: false, error: message };
      if (debugOut) badResult.debug = debugOut;

      results.push(badResult);
    }
  }

  const allResults = [...igProcessingResults, ...results];
  return NextResponse.json({ ok: true, processed: allResults.length, results: allResults, ...budgetReport() });
}

export async function POST(req: Request) {
  try {
    return await runWorker(req);
  } catch (e: any) {
    return NextResponse.json({ ok: false, error: e.message || "Unknown error" }, { status: 500 });
  }
}

export async function GET(req: Request) {
  try {
    return await runWorker(req);
  } catch (e: any) {
    return NextResponse.json({ ok: false, error: e.message || "Unknown error" }, { status: 500 });
  }
}
