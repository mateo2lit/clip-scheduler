import { freePostRefusal, introductory, paidLink, readFreeSlots } from "@/lib/freePosts";
import { NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { uploadSupabaseVideoToYouTube, setYouTubeThumbnail, CATEGORY_IDS } from "@/lib/youtubeUpload";
import { uploadSupabaseVideoToTikTok, checkTikTokPublishStatus } from "@/lib/tiktokUpload";
import { getTikTokAccessToken } from "@/lib/tiktok";
import { uploadSupabaseVideoToFacebook, postTextToFacebook } from "@/lib/facebookUpload";
import { createInstagramContainer, checkAndPublishInstagramContainer, postInstagramFirstComment } from "@/lib/instagramUpload";
import { uploadSupabaseVideoToLinkedIn, postTextToLinkedIn } from "@/lib/linkedinUpload";
import {
  uploadToBluesky,
  BLUESKY_DIRECT_UPLOAD_MAX_BYTES,
  startBlueskyVideoJob,
  checkBlueskyVideoJob,
  publishBlueskyVideoPost,
  postTextToBluesky,
} from "@/lib/blueskyUpload";
import { startXVideo, checkXVideo, createXVideoPost, postTextToX } from "@/lib/xUpload";
import { startPinterestVideo, checkPinterestVideo, createPinterestPin, pinterestCoverUrl } from "@/lib/pinterestUpload";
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
import { renderGate, RENDER_FAILED_MESSAGE, RENDER_TIMEOUT_MS } from "@/lib/renderGate";
import { getWorkerSecret, getCronSecret } from "@/lib/workerSecret";
import { splitByRound, groupIsFinished } from "@/lib/groupSummary";
import { sameOwner, ACCOUNT_NOT_IN_TEAM_MESSAGE } from "@/lib/ownership";
import { freshAccountToken } from "@/lib/freshAccountToken";
import {
  ACCOUNT_REMOVED_MESSAGE,
  accountRemovedWhileProcessing,
  BRIEF_RETRIES,
  briefRetriesSoFar,
  briefRetryMessage,
  couldNotConfirmMessage,
  DAILY_LIMIT_FAILED_MESSAGE,
  DAILY_LIMIT_MOVED_MESSAGE,
  fairOrder,
  isBriefError,
  isReconnectError,
  isXUsageCap,
  isYouTubeDailyLimit,
  joinCaption,
  mayBeLive,
  MAYBE_POSTED_MESSAGE as MAYBE_POSTED_MSG,
  nextPacificMidnight,
  outcomeUnknown,
  pickProcessingRows,
  PLAN_ENDED_MESSAGE,
  planEnded,
  processingTimedOut,
  slowCheckTurn,
  youtubeConfirmationCutoff,
  YOUTUBE_UNCONFIRMED,
  publishableTitle,
  reconnectToConfirmMessage,
  removeUploadFile,
  retryMode,
  runLimited,
  stillProcessingMessage,
  textPostBody,
  UPLOAD_STOPPED_MESSAGE,
} from "@/lib/postingRules";
import { approvalAtClaim } from "@/lib/services/claimApproval";
import { skippedApproval } from "@/lib/services/postRows";

export const runtime = "nodejs";
export const maxDuration = 300;

/** Posts handled at the same time, never two on the same platform account. */
const CONCURRENCY = 3;
/** Posts claimed per run: up to 5 for each of the CONCURRENCY lanes, as far as CLAIM_DEADLINE_MS allows. */
const MAX_BATCH = 15;
/** Due posts read per run, so accounts further down the list get a turn too. */
const DUE_READ_LIMIT = 200;
/** Processing rows read per run; pickProcessingRows chooses the ones that are checked. */
const PROCESSING_READ_LIMIT = 500;
/** Recent and slow processing rows checked per run. A check is one or two short requests. */
const PROCESSING_CHECKS = { fresh: 30, slow: 15 };
/** Comfortably past maxDuration (5 min), so only posts from a killed run match. */
const STUCK_POSTING_MINUTES = 15;
/**
 * No post is claimed (and no processing row checked) after this long into a run. That leaves a post
 * claimed last at least 190 seconds to upload before maxDuration (300 s) kills the run; one that
 * needs longer can still be cut off. What is left waits for the next run, a minute later at most.
 */
const CLAIM_DEADLINE_MS = 110_000;
/**
 * The checks on processing posts come first, but after this long no new one starts and the due posts
 * go ahead, so a platform that is slow to answer can't hold them up.
 */
const CHECK_PHASE_MS = 45_000;
/** Longest wait for YouTube's answer about an upload. The other platforms' libraries have their own. */
const YOUTUBE_STATUS_TIMEOUT_MS = 15_000;
/** A video YouTube still doesn't know this long after taking it was removed: nothing is left to wait for. */
const YOUTUBE_MISSING_MS = 24 * 60 * 60 * 1000;
/** After this many checks without an answer, a platform isn't asked again in the same run. */
const SILENT_AFTER = 2;
/** A run can't live past maxDuration, so a post another run claimed longer ago isn't being sent any more. */
const OTHER_RUN_MS = 330_000;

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
 * included), the email is sent as before. Returns false when nothing was sent because of the limit.
 */
async function sendReconnectEmailThrottled(email: string, provider: string, accountId: string | null | undefined): Promise<boolean> {
  if (!accountId) {
    await sendReconnectEmail(email, provider);
    return true;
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
    return true;
  }
  if (!claimed) return false; // emailed within the last 24 hours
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
  return true;
}

/** The state each group was last summed up in. Posts of a group can finish at the same moment. */
const summarizedGroups = new Map<string, string>();

/** True for the first caller that sees a finished group in this state (a retry changes the state). */
function firstToSummarize(groupId: string, posts: any[]): boolean {
  const state = posts.map((p) => `${p.id}:${p.status}:${p.ig_container_created_at}`).sort().join("|");
  if (summarizedGroups.get(groupId) === state) return false;
  if (summarizedGroups.size > 1000) summarizedGroups.clear();
  summarizedGroups.set(groupId, state);
  return true;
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
    if (!firstToSummarize(groupId, groupPosts)) return;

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
        if (isReconnectError(p.last_error) && info.notifyReconnect) {
          await sendReconnectEmailThrottled(info.email, p.provider, p.platform_account_id);
        }
      }
    }
  } catch (e) {
    console.error("checkAndNotifyGroup error:", e);
  }
}

/**
 * Bluesky rotates the refresh token on every refresh, so the new pair must be saved, over the one in
 * `acct`. Passed to the Bluesky library, which calls it right after a renewal. Never throws.
 */
async function saveBlueskyTokens(
  acct: { id: string; access_token: string | null; refresh_token: string | null },
  next: { accessJwt: string; refreshJwt: string }
): Promise<void> {
  if (next.accessJwt === acct.access_token && next.refreshJwt === (acct.refresh_token || acct.access_token)) return;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const { error } = await supabaseAdmin
        .from("platform_accounts")
        .update({ access_token: next.accessJwt, refresh_token: next.refreshJwt, updated_at: new Date().toISOString() })
        .eq("id", acct.id);
      if (!error) {
        acct.access_token = next.accessJwt;
        acct.refresh_token = next.refreshJwt;
        return;
      }
      console.error("[worker] Bluesky tokens not saved:", error.message);
    } catch (e: any) {
      console.error("[worker] Bluesky tokens not saved:", e?.message);
    }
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
  const allPosted = async () => {
    const { data: uploadPosts, error } = await supabaseAdmin
      .from("scheduled_posts")
      .select("status")
      .eq("upload_id", uploadId);
    return !error && !!uploadPosts && uploadPosts.length > 0 && uploadPosts.every((p: any) => p.status === "posted");
  };
  try {
    // When the file can't be removed the row stays as it was, and the nightly cleanup tries again.
    if (await allPosted()) await removeUploadFile(supabaseAdmin, { id: uploadId, bucket, path: storagePath }, allPosted);
  } catch {
    // Non-fatal
  }
}

const SAVE_POSTED_RETRY_DELAYS_MS = [250, 750, 1500];

/**
 * Writes the "posted" (or "processing") update after the platform accepted the post, retrying
 * briefly. Returns false if it never succeeds, or if another run already saved the row as posted;
 * the caller then skips notifications and cleanup and must not mark
 * the row failed (a Retry would post it twice). With `park`, a best-effort second write leaves
 * the row in "posting" with MAYBE_POSTED_MSG and the platform's id for the post or upload, so the stuck-post sweep
 * fails it with that message instead of "Please retry". If the database is down this write fails
 * too, and the sweep falls back to its usual message.
 */
async function savePosted(
  postId: string,
  patch: { platform_post_id?: string | null; [key: string]: unknown },
  park: { fromStatus: "posting" | "ig_processing" } | null,
  /** Save only while the row still has this status. */
  onlyFrom?: string
): Promise<boolean> {
  let lastError = "";
  for (let attempt = 0; attempt <= SAVE_POSTED_RETRY_DELAYS_MS.length; attempt++) {
    if (attempt > 0) await new Promise((r) => setTimeout(r, SAVE_POSTED_RETRY_DELAYS_MS[attempt - 1]));
    try {
      const save = supabaseAdmin.from("scheduled_posts").update(patch).eq("id", postId);
      const { data, error } = await (onlyFrom ? save.eq("status", onlyFrom) : save.neq("status", "posted")).select("id");
      // No row changed: another run saved it (and sent the email), or the post was deleted.
      if (!error) return !(Array.isArray(data) && data.length === 0);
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
        .update({
          status: "posting",
          platform_post_id: patch.platform_post_id ?? null,
          last_error: MAYBE_POSTED_MSG,
          // With the upload's id, Retry can check on it instead of sending the video again.
          ...(patch.ig_container_id ? { ig_container_id: patch.ig_container_id } : {}),
        })
        .eq("id", postId)
        .eq("status", park.fromStatus);
    } catch {
      // Best effort: the sweep still fails the row, with its generic message
    }
  }
  return false;
}

/** The platform took the upload but isn't finished: later runs check on `containerId`. */
async function saveProcessing(postId: string, containerId: string): Promise<void> {
  await savePosted(postId, {
    status: "ig_processing",
    ig_container_id: containerId,
    ig_container_created_at: new Date().toISOString(),
    last_error: null,
  }, { fromStatus: "posting" });
}

/** Emails about one finished post; a post in a group waits for the group's summary instead. */
async function notifyFailed(post: any, message: string) {
  const provider = post.provider || "youtube";
  if (post.group_id) {
    await checkAndNotifyGroup(post.group_id, post.user_id, post.title || "Untitled");
    return;
  }
  const info = await getNotificationInfo(post.user_id);
  if (!info) return;
  // Already told to reconnect today: still say that this post didn't go out.
  const toldToReconnect = isReconnectError(message) && info.notifyReconnect
    && (await sendReconnectEmailThrottled(info.email, provider, post.platform_account_id));
  if (!toldToReconnect && info.notifyFailed) {
    await sendPostFailedEmail(info.email, post.title || "Untitled", provider, message);
  }
}

async function notifyPosted(post: any) {
  if (post.group_id) {
    await checkAndNotifyGroup(post.group_id, post.user_id, post.title || "Untitled");
    return;
  }
  const info = await getNotificationInfo(post.user_id);
  if (info?.notifySuccess) await sendPostSuccessEmail(info.email, post.title || "Untitled", [post.provider || "youtube"]);
}

/**
 * Marks a post failed, but only while this run still holds it (`from`), so a post that another
 * run has published can't be turned into a failure. `forgetUpload` drops the platform's upload
 * id: use it only when the platform said this upload will never go out, because Retry then sends
 * the video again instead of checking on it (or with a message that is mayBeLive: Retry asks first).
 */
async function markFailed(
  post: any,
  message: string,
  { from, forgetUpload = false }: { from: string[]; forgetUpload?: boolean }
): Promise<void> {
  const { data, error } = await supabaseAdmin
    .from("scheduled_posts")
    .update({ status: "failed", last_error: message, ...(forgetUpload ? { ig_container_id: null } : {}) })
    .eq("id", post.id)
    .in("status", from)
    .select("id");
  if (error || !data || data.length === 0) return;
  await notifyFailed(post, message);
}

/** A post went out, so the account's login works: takes back "we told the owner to reconnect". Best effort. */
async function clearReconnectFlag(accountId: string | null | undefined): Promise<void> {
  if (!accountId) return;
  try {
    await supabaseAdmin
      .from("platform_accounts")
      .update({ last_reconnect_email_at: null })
      .eq("id", accountId)
      .not("last_reconnect_email_at", "is", null);
  } catch {
    // The flag only drives a badge and an email limit
  }
}

const isRegularYouTube = (post: any) => (post.provider || "youtube") === "youtube" && !post.youtube_settings?.is_short;

/**
 * Deletes the source file of a post that finished processing, once every post using it is posted.
 * For Instagram, TikTok, Bluesky and Shorts this is off unless NIGHTLY_FILE_CLEANUP is "on", the
 * same switch as the nightly cleanup: AI Clips still reads the source of an uncaptioned clip after
 * it is posted. X, Pinterest and regular YouTube videos follow the rule for posts that finish at once.
 */
async function cleanUpAfterProcessing(post: any, defaultBucket: string) {
  const uploadId: string | null | undefined = post.upload_id;
  const always = post.provider === "x" || post.provider === "pinterest" || isRegularYouTube(post);
  if (!uploadId || (!always && (process.env.NIGHTLY_FILE_CLEANUP ?? "").trim() !== "on")) return;
  // Every column: naming one the table doesn't have fails the whole read.
  const { data: upload } = await supabaseAdmin
    .from("uploads")
    .select("*")
    .eq("id", uploadId)
    .maybeSingle();
  if (!upload) return;
  const probed = pickFirstNonEmpty(upload, ["file_path", "storage_path", "path", "object_path"]);
  if (probed.value) await checkAndMaybeDeleteFile(uploadId, (upload as any).bucket?.trim() || defaultBucket, probed.value);
}

type ProcessingOutcome =
  /** `refusal`: why the platform didn't take the post yet, for when it never does. */
  | { status: "processing"; refusal?: string }
  | { status: "posted"; platformPostId: string | null; platformMediaId?: string | null }
  /**
   * `rejected`: the platform will never publish this upload. Otherwise Retry checks on it again.
   * `dropId`: the platform's id has to go all the same (its error then makes Retry ask first).
   */
  | { status: "failed"; error: string; rejected?: boolean; dropId?: boolean };

/** Takes the row for publishing (false when another run has it), and says whether this run did. */
type ProcessingClaim = { take: () => Promise<boolean>; taken: () => boolean };

/** The account a processing post went out through, checked against the post's team. */
async function loadProcessingAccount(
  post: any,
  columns: string
): Promise<{ acct: any; failure?: undefined } | { acct?: undefined; failure: ProcessingOutcome }> {
  // YouTube's ids are not kept once its account is disconnected, as in /api/platform-accounts.
  const removed = { failure: { status: "failed" as const, error: accountRemovedWhileProcessing(post.provider), dropId: post.provider === "youtube" } };
  // No account on the post: it was disconnected. Another account of the team can't answer for it.
  if (!post.platform_account_id) return removed;
  const { data: acct, error } = await supabaseAdmin
    .from("platform_accounts")
    .select(`id, team_id, user_id, ${columns}`)
    .eq("id", post.platform_account_id)
    .maybeSingle();
  // Without the database's own words: "JWT expired", say, would read as a login that ran out.
  if (error) throw readFailed("this post's account", error.message);
  if (!acct) return removed;
  // Before any token refresh or write-back: never touch another team's tokens.
  if (!sameOwner(post, acct as any)) return { failure: { status: "failed", error: ACCOUNT_NOT_IN_TEAM_MESSAGE } };
  return { acct };
}

/** Gives up waiting after `ms`. Only for questions: the request itself goes on. */
async function answerWithin<T>(ms: number, work: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`no answer within ${ms / 1000} seconds`)), ms);
  });
  try {
    return await Promise.race([work, late]);
  } finally {
    clearTimeout(timer);
  }
}

/** True when a platform didn't answer in time, in the words of the libraries here or of fetch. */
const isNoAnswer = (e: any) => /no answer within|aborted due to timeout/i.test(e?.message ?? "") || e?.name === "TimeoutError";

async function checkYouTube(post: any, defaultBucket: string): Promise<ProcessingOutcome> {
  const { acct, failure } = await loadProcessingAccount(post, "refresh_token");
  if (failure) return failure;
  if (!acct.refresh_token) return { status: "failed", error: reconnectToConfirmMessage("youtube") };

  // Renewing a Google login doesn't replace the saved one, so giving up on it loses nothing.
  const auth = await answerWithin(YOUTUBE_STATUS_TIMEOUT_MS, getYouTubeOAuthClient({ refreshToken: acct.refresh_token }));
  const youtube = getYouTubeApi(auth);
  const resp = await answerWithin(YOUTUBE_STATUS_TIMEOUT_MS, youtube.videos.list({
    part: ["status", "processingDetails"],
    id: [post.ig_container_id],
  }));
  const video = resp.data.items?.[0];
  if (!video) {
    if (Date.now() - Date.parse(post.ig_container_created_at ?? "") < YOUTUBE_MISSING_MS) return { status: "processing" };
    return { status: "failed", rejected: true, error: "YouTube video not found after upload. It may have been removed." };
  }
  const processing = video.processingDetails;
  const uploadStatus = video.status?.uploadStatus;
  if (processing?.processingStatus === "failed" || ["failed", "rejected", "deleted"].includes(uploadStatus ?? "")) {
    const reason = uploadStatus === "deleted" ? "deleted" : processing?.processingFailureReason ?? video.status?.failureReason ?? video.status?.rejectionReason ?? "unknown reason";
    return { status: "failed", rejected: true, error: `YouTube processing failed: ${reason}` };
  }
  const accepted = processing?.processingStatus === "succeeded" || uploadStatus === "processed";
  if (accepted) {
    // YouTube only reliably keeps a Short's custom thumbnail once processing is done. A regular
    // video got its thumbnail with the upload.
    if (post.thumbnail_path && post.upload_id && !isRegularYouTube(post)) {
      const { data: upload } = await supabaseAdmin.from("uploads").select("bucket").eq("id", post.upload_id).maybeSingle();
      await setYouTubeThumbnail(youtube, post.ig_container_id, upload?.bucket?.trim() || defaultBucket, post.thumbnail_path);
    }
    return { status: "posted", platformPostId: post.ig_container_id };
  }
  return { status: "processing" };
}

async function checkTikTok(post: any): Promise<ProcessingOutcome> {
  const { acct, failure } = await loadProcessingAccount(post, "access_token, refresh_token, expiry");
  if (failure) return failure;
  if (!acct.refresh_token) return { status: "failed", error: reconnectToConfirmMessage("tiktok") };

  const accessToken = await freshAccountToken(supabaseAdmin, acct, getTikTokAccessToken);
  const result = await checkTikTokPublishStatus(post.ig_container_id, accessToken);
  if (result.status === "posted") {
    // The public id often comes later; fillTikTokPostIds() swaps it in.
    return { status: "posted", platformPostId: result.postId ?? post.ig_container_id };
  }
  if (result.status === "failed") {
    return { status: "failed", rejected: true, error: `TikTok publish failed: ${result.failReason}` };
  }
  return { status: "processing" };
}

async function checkBluesky(post: any, claim: ProcessingClaim): Promise<ProcessingOutcome> {
  const job = await checkBlueskyVideoJob(post.ig_container_id);
  if (job.status === "processing") return { status: "processing" };
  if (job.status === "failed") return { status: "failed", rejected: true, error: job.error };

  const { acct, failure } = await loadProcessingAccount(post, "access_token, refresh_token, platform_user_id");
  if (failure) return failure;
  if (!acct.access_token || !acct.platform_user_id) return { status: "failed", error: reconnectToConfirmMessage("bluesky") };

  // Creating the post is the one step that must never run twice, so take the row first.
  if (!(await claim.take())) return { status: "processing" };
  const settings = (post.bluesky_settings ?? {}) as any;
  let sent = false;
  try {
    const result = await publishBlueskyVideoPost({
      did: acct.platform_user_id,
      accessJwt: acct.access_token,
      refreshJwt: acct.refresh_token || acct.access_token,
      blob: job.blob,
      caption: settings.description_override || joinCaption(post.title, post.description),
      ...blueskyExtras(settings),
      onPublish: () => { sent = true; },
      onSession: (next) => saveBlueskyTokens(acct, next),
    });
    await saveBlueskyTokens(acct, result);
    return { status: "posted", platformPostId: result.uri };
  } catch (e: any) {
    const failed = publishFailure("bluesky", e, sent);
    // When Bluesky said no: it drops unused videos after a while, so Retry uploads it afresh.
    const refused = failed.status === "failed" && failed.error === (e?.message || "Unknown error");
    return refused ? { ...failed, rejected: true } : failed;
  }
}

/**
 * What an error while making the post means, once the platform holds the finished video. Until the
 * request that publishes went out (`sent`), or when it was refused for coming too soon, the next run
 * can safely try again. Without a clear refusal the post may be live, so it is never sent twice.
 */
function publishFailure(provider: string, e: any, sent: boolean): ProcessingOutcome {
  const message = e?.message || "Unknown error";
  if (isReconnectError(message) || (sent && /failed: 401\b/.test(message))) {
    return { status: "failed", error: reconnectToConfirmMessage(provider) };
  }
  if (!sent || (/failed: 429\b/.test(message) && !isXUsageCap(message))) {
    console.error(`[worker] ${provider} post not made yet:`, message);
    return { status: "processing", ...(/failed: \d{3}\b/.test(message) ? { refusal: message } : {}) };
  }
  if (!/failed: 4\d\d\b/.test(message)) return { status: "failed", error: MAYBE_POSTED_MSG };
  // The video itself is gone or was never good: only a new upload can help.
  const badVideo = /failed: 400\b/.test(message) && /\bmedia[\s_.]*ids?\b/i.test(message);
  return { status: "failed", error: message, ...(badVideo ? { rejected: true } : {}) };
}

async function checkX(post: any, claim: ProcessingClaim): Promise<ProcessingOutcome> {
  if (await planEndedFor(post)) return { status: "failed", error: PLAN_ENDED_MESSAGE };
  const { acct, failure } = await loadProcessingAccount(post, "access_token, refresh_token, expiry");
  if (failure) return failure;
  if (!acct.refresh_token) return { status: "failed", error: reconnectToConfirmMessage("x") };

  const login = { platformAccountId: acct.id, accessToken: acct.access_token, refreshToken: acct.refresh_token, expiresAt: acct.expiry };
  const video = await checkXVideo({ ...login, mediaId: post.ig_container_id });
  if (video.status !== "ready") return video;

  // Making the post is the one step that must never run twice, so take the row first.
  if (!(await claim.take())) return { status: "processing" };
  let sent = false;
  try {
    const { tweetId } = await createXVideoPost({
      ...login,
      mediaId: post.ig_container_id,
      text: post.x_settings?.description_override || joinCaption(post.title, post.description),
      postFields: xExtras((post.x_settings ?? {}) as any),
      onPublish: () => { sent = true; },
    });
    return { status: "posted", platformPostId: tweetId };
  } catch (e: any) {
    const failed = publishFailure("x", e, sent);
    // X didn't know the video when asked, and refused the post too: only a new upload can help.
    const refused = failed.status === "failed" && failed.error === (e?.message || "Unknown error");
    return video.unknown && refused ? { ...failed, rejected: true } : failed;
  }
}

async function checkPinterest(post: any, claim: ProcessingClaim, defaultBucket: string): Promise<ProcessingOutcome> {
  const { acct, failure } = await loadProcessingAccount(post, "access_token");
  if (failure) return failure;
  if (!acct.access_token) return { status: "failed", error: reconnectToConfirmMessage("pinterest") };
  const settings = (post.pinterest_settings ?? {}) as any;
  if (!settings.board_id) return { status: "failed", error: "No Pinterest board selected for this post." };

  const video = await checkPinterestVideo(post.ig_container_id, acct.access_token);
  if (video.status !== "ready") return video;

  // The thumbnail becomes the video's cover, unless a cover frame was picked for this post.
  let coverImageUrl: string | undefined;
  if (post.thumbnail_path && !hasCoverFrame(settings)) {
    const { data: upload } = await supabaseAdmin.from("uploads").select("bucket").eq("id", post.upload_id).maybeSingle();
    coverImageUrl = await pinterestCoverUrl(upload?.bucket?.trim() || defaultBucket, post.thumbnail_path);
  }

  // Making the Pin is the one step that must never run twice, so take the row first.
  if (!(await claim.take())) return { status: "processing" };
  let sent = false;
  try {
    const pin = await createPinterestPin({
      accessToken: acct.access_token,
      mediaId: post.ig_container_id,
      title: publishableTitle(post.title),
      description: settings.description_override ?? post.description ?? "",
      boardId: settings.board_id,
      extras: pinterestExtras(settings),
      coverImageUrl,
      onPublish: () => { sent = true; },
    });
    return { status: "posted", platformPostId: pin.platform_post_id };
  } catch (e: any) {
    return publishFailure("pinterest", e, sent);
  }
}

async function checkInstagram(post: any, claim: ProcessingClaim): Promise<ProcessingOutcome> {
  const { acct, failure } = await loadProcessingAccount(post, "access_token, ig_user_id");
  if (failure) return failure;
  if (!acct.access_token || !acct.ig_user_id) return { status: "failed", error: reconnectToConfirmMessage("instagram") };

  const r = await checkAndPublishInstagramContainer({
    containerId: post.ig_container_id,
    igUserId: acct.ig_user_id,
    accessToken: acct.access_token,
    beforePublish: claim.take,
  });
  if (r.status === "error") return { status: "failed", rejected: r.rejected, error: r.error || "Unknown error" };
  if (r.status !== "posted") return { status: "processing" };

  const settings = (post.instagram_settings ?? {}) as any;
  const comment = typeof settings.first_comment === "string" ? settings.first_comment.trim() : "";
  // Only for the run that published it (it has the media id). Stories don't take comments.
  if (comment && r.instagramMediaId && settings.ig_type !== "story") {
    await postInstagramFirstComment({ mediaId: r.instagramMediaId, accessToken: acct.access_token, text: comment });
  }
  return {
    status: "posted",
    // The permalink is what the Posted page links to; the numeric media ID stays in
    // platform_media_id, which the metrics and comments fetchers read first.
    platformPostId: r.permalink || r.instagramMediaId || null,
    platformMediaId: r.instagramMediaId || null,
  };
}

/** TikTok's public video id can take minutes to hours to appear, so look for it for a day. */
const TIKTOK_ID_LOOKBACK_MS = 24 * 60 * 60 * 1000;

/**
 * Posted TikToks are saved with TikTok's upload id until it gives out the public video id, which
 * links and statistics need. Checks a few of the last day's posts. Never throws.
 */
async function fillTikTokPostIds(): Promise<void> {
  try {
    const { data: rows, error } = await supabaseAdmin
      .from("scheduled_posts")
      .select("id, team_id, user_id, provider, platform_post_id, platform_account_id, tiktok_settings")
      .eq("provider", "tiktok")
      .eq("status", "posted")
      .gt("posted_at", new Date(Date.now() - TIKTOK_ID_LOOKBACK_MS).toISOString())
      .order("posted_at", { ascending: true })
      .limit(200);
    if (error || !rows) return;
    // Only public posts ever get a public id.
    const waiting = (rows as any[]).filter((p) =>
      p.platform_account_id && p.platform_post_id && !/^\d+$/.test(p.platform_post_id) &&
      p.tiktok_settings?.privacy_level === "PUBLIC_TO_EVERYONE");
    // A different starting point each time, so every waiting post gets its turn.
    const start = waiting.length > 3 ? Math.floor(Date.now() / 60_000) % waiting.length : 0;
    for (const post of [...waiting.slice(start), ...waiting.slice(0, start)].slice(0, 3)) {
      const { acct, failure } = await loadProcessingAccount(post, "access_token, refresh_token, expiry");
      if (failure || !acct.refresh_token) continue;
      const accessToken = await freshAccountToken(supabaseAdmin, acct, getTikTokAccessToken);
      const result = await checkTikTokPublishStatus(post.platform_post_id, accessToken);
      if (!result.postId) continue;
      await supabaseAdmin
        .from("scheduled_posts")
        .update({ platform_post_id: result.postId })
        .eq("id", post.id)
        .eq("platform_post_id", post.platform_post_id);
    }
  } catch (e: any) {
    console.error("[worker] TikTok video ids not checked:", e?.message);
  }
}

/**
 * True when the plan of the post's team ended. When that can't be read, the post goes out. A team on
 * its free posts needs this one reserved; when that can't be read it throws, to try again next run.
 */
async function planEndedFor(post: any): Promise<boolean> {
  if (!post.team_id) return false;
  let team: any;
  try {
    const { data, error } = await supabaseAdmin.from("teams").select("*").eq("id", post.team_id).maybeSingle();
    if (error) throw error;
    team = data;
  } catch (e: any) {
    console.error("[worker] plan not read:", e?.message);
    return false;
  }
  if (!introductory(team)) return planEnded(team?.plan_status);
  if (paidLink(post)) return true;
  const slots = await readFreeSlots(supabaseAdmin, post.team_id, team)
    .catch((e: any) => { throw readFailed("this workspace's free posts", e?.message); });
  return !slots?.some((slot) => slot.post_id === post.id);
}

/** True when another run is sending a post on this account right now. */
async function sendingInAnotherRun(accountId: string): Promise<boolean> {
  const { data, error } = await supabaseAdmin
    .from("scheduled_posts")
    .select("id")
    .eq("status", "posting")
    .eq("platform_account_id", accountId)
    .gt("ig_container_created_at", new Date(Date.now() - OTHER_RUN_MS).toISOString())
    .limit(1);
  return !error && !!data && data.length > 0;
}

/** Posts that share one of these are never handled at the same time. */
function lanesOf(post: any): string[] {
  const keys = post.platform_account_id ? [`account:${post.platform_account_id}`] : [];
  // A small Bluesky video is held in memory while it is sent, so only one of those at a time.
  if (post.provider === "bluesky" && post.status !== "ig_processing" && post.post_type !== "text") keys.push("in-memory video");
  return keys;
}

/** A failed database read: worth another try, and in words that don't blame the login. */
const readFailed = (what: string, message: string) => {
  console.error(`[worker] ${what} not read:`, message);
  return Object.assign(new Error(`Couldn't load ${what}. Retry the post.`), { brief: true });
};

// YouTube can stay unconfirmed indefinitely. Its oldest uploads must never
// fill the ordinary 500-row window. Split by age, even before the first
// unconfirmed message is saved. A legacy upload with no timestamp gets its
// first check immediately and moves to the backlog if still unconfirmed.
async function processingQueue(now: number) {
  const cutoff = youtubeConfirmationCutoff(now);
  const turn = slowCheckTurn(now);
  const { fresh, slow } = PROCESSING_CHECKS;
  const ordinary = supabaseAdmin.from("scheduled_posts").select("*")
    .eq("status", "ig_processing")
    .in("provider", ["instagram", "tiktok", "youtube", "bluesky", "x", "pinterest"])
    .or(`provider.neq.youtube,ig_container_created_at.gte.${cutoff},and(ig_container_created_at.is.null,last_error.is.null)`)
    .order("ig_container_created_at", { ascending: true, nullsFirst: true })
    .order("id", { ascending: true })
    .limit(PROCESSING_READ_LIMIT);
  const overdue = (withCount: boolean) => supabaseAdmin.from("scheduled_posts")
    .select("*", withCount ? { count: "exact" } : {})
    .eq("status", "ig_processing").eq("provider", "youtube")
    .or(`ig_container_created_at.lt.${cutoff},and(ig_container_created_at.is.null,last_error.not.is.null)`)
    .order("ig_container_created_at", { ascending: true, nullsFirst: true })
    .order("id", { ascending: true });
  const [current, first] = await Promise.all([ordinary, turn === null ? null : overdue(true).limit(slow)]);
  const rows = current.data ?? [];
  if (turn === null || !first?.count || !first.data?.length) {
    return pickProcessingRows(rows, now, fresh, slow);
  }

  // Keep the 15 slow checks shared. Reserve five for overdue YouTube when
  // both queues are busy, and use any spare capacity for either queue.
  const otherSlow = pickProcessingRows(rows, now, 0, slow).length;
  const capacity = Math.min(first.count, Math.max(5, slow - otherSlow));
  const start = first.count <= capacity ? 0 : (turn * capacity) % first.count;
  let batch = first.data.slice(0, capacity);
  if (start > 0) {
    const { data } = await overdue(false).range(start, start + capacity - 1);
    // At the end of the list wrap to the start. A concurrent status change
    // may have shifted the page, so never check one id twice in this run.
    const seen = new Set(data?.map(row => row.id));
    batch = [...(data ?? []), ...batch.filter(row => !seen.has(row.id))].slice(0, capacity);
  }
  // Give one overdue check a lane before the ordinary queue can spend the
  // time budget. Leave the other lanes available for ordinary checks.
  const currentIds = new Set(rows.map(row => row.id));
  const [head, ...tail] = batch.filter(row => !currentIds.has(row.id));
  const picked = pickProcessingRows(rows, now, fresh, slow - batch.length);
  return head ? [head, ...picked, ...tail] : picked;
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
  // Optional debug override, for one named post only
  const setUploadId = postId ? params.get("setUploadId") : null;

  const DEFAULT_BUCKET = process.env.UPLOADS_BUCKET || "uploads";

  // ── Fail posts whose worker run died mid-upload ────────────────────────────
  // A claimed post sits in "posting" only while one run uploads it. Runs are capped at
  // maxDuration, so a post still "posting" long after its claim (ig_container_created_at
  // is stamped at claim time) belongs to a run that was killed and would never finish.
  {
    const stuckCutoff = new Date(Date.now() - STUCK_POSTING_MINUTES * 60 * 1000).toISOString();
    const stuckMsg = UPLOAD_STOPPED_MESSAGE;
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

  // ── Process ig_processing posts first (YouTube, Instagram, TikTok, Bluesky, X, Pinterest) ─
  // The platform already holds these uploads. A check that fails for a passing reason (network,
  // rate limit, outage) therefore changes nothing: the next run asks again. A post is failed only
  // when the platform rejected it, when we can no longer ask, or when it has taken far too long.
  const igProcessingResults: any[] = [];
  // Accounts in use, shared by the checks and the due posts: the two can overlap.
  const busyLanes = new Set<string>();
  let checksDone: Promise<void> = Promise.resolve();
  {
    const igPosts = await processingQueue(Date.now());
    const unanswered = new Map<string, number>();
    const checkOne = async (igPost: any): Promise<void> => {
      const provider: string = igPost.provider;

      // Publishing moves the row to "posting" first, so an overlapping run can't publish it too.
      // If this run dies there, the sweep above fails the row with the "check first" message.
      let taken = false;
      const claim: ProcessingClaim = {
        taken: () => taken,
        take: async () => {
          const { data, error } = await supabaseAdmin
            .from("scheduled_posts")
            .update({ status: "posting", last_error: MAYBE_POSTED_MSG, ig_container_created_at: new Date().toISOString() })
            .eq("id", igPost.id)
            .eq("status", "ig_processing")
            .select("id");
          taken = !error && !!data && data.length > 0;
          return taken;
        },
      };

      let outcome: ProcessingOutcome;
      try {
        if ((unanswered.get(provider) ?? 0) >= SILENT_AFTER) throw new Error(`${provider} isn't answering in this run`);
        if (!igPost.ig_container_id) {
          outcome = { status: "failed", rejected: true, error: "Missing publish/container ID" };
        } else if (provider === "youtube") {
          outcome = await checkYouTube(igPost, DEFAULT_BUCKET);
        } else if (provider === "tiktok") {
          outcome = await checkTikTok(igPost);
        } else if (provider === "bluesky") {
          outcome = await checkBluesky(igPost, claim);
        } else if (provider === "x") {
          outcome = await checkX(igPost, claim);
        } else if (provider === "pinterest") {
          outcome = await checkPinterest(igPost, claim, DEFAULT_BUCKET);
        } else {
          outcome = await checkInstagram(igPost, claim);
        }
        if (outcome.status === "processing" && provider !== "youtube" && processingTimedOut(provider, igPost.ig_container_created_at, Date.now())) {
          outcome = { status: "failed", error: outcome.refusal ?? stillProcessingMessage(provider) };
        }
      } catch (e: any) {
        const message = e?.message || "Unknown error";
        if (isNoAnswer(e)) unanswered.set(provider, (unanswered.get(provider) ?? 0) + 1);
        console.error(`[worker] checking ${provider} post ${igPost.id} failed:`, message);
        if (claim.taken() && provider !== "instagram") {
          // Taken to publish, so it may be live. Only Instagram can be asked whether it is.
          outcome = { status: "failed", error: MAYBE_POSTED_MSG };
        } else if (isReconnectError(message)) {
          outcome = { status: "failed", error: reconnectToConfirmMessage(provider) };
        } else if (provider !== "youtube" && processingTimedOut(provider, igPost.ig_container_created_at, Date.now(), message)) {
          outcome = { status: "failed", error: couldNotConfirmMessage(provider) };
        } else {
          outcome = { status: "processing" };
        }
      }

      try {
        if (outcome.status === "processing") {
          if (provider === "youtube" && igPost.last_error !== YOUTUBE_UNCONFIRMED &&
              processingTimedOut(provider, igPost.ig_container_created_at, Date.now())) {
            const { error } = await supabaseAdmin.from("scheduled_posts")
              .update({ last_error: YOUTUBE_UNCONFIRMED })
              .eq("id", igPost.id).eq("status", "ig_processing").eq("ig_container_id", igPost.ig_container_id);
            if (error) console.error("[worker] could not save confirmation status");
          }
          // Taken but not published, or not confirmed (Instagram): back to processing, with its
          // original start time, so the next run asks the platform again.
          if (claim.taken()) {
            await supabaseAdmin
              .from("scheduled_posts")
              .update({ status: "ig_processing", last_error: null, ig_container_created_at: igPost.ig_container_created_at })
              .eq("id", igPost.id)
              .eq("status", "posting");
          }
          return;
        }

        // A run that didn't take the row may only touch it while it is still in processing.
        const held: "posting" | "ig_processing" = claim.taken() ? "posting" : "ig_processing";

        if (outcome.status === "failed") {
          await markFailed(igPost, outcome.error, { from: [held], forgetUpload: outcome.rejected || outcome.dropId });
          igProcessingResults.push({ id: igPost.id, ok: false, error: outcome.error });
          return;
        }

        // YouTube and TikTok are not parked if the save fails: the next run re-checks them and
        // saves it then. The others are: left in ig_processing they could be published again
        // (Bluesky, X, Pinterest) or lose their link (Instagram).
        const recheckIsHarmless = provider === "youtube" || provider === "tiktok";
        // Found already published on Instagram: another run may be about to save it with its link,
        // so leave the row alone if one has taken it.
        const onlyFrom = provider === "instagram" && !claim.taken() ? "ig_processing" : undefined;
        const saved = await savePosted(igPost.id, {
          status: "posted",
          posted_at: new Date().toISOString(),
          platform_post_id: outcome.platformPostId,
          ...(outcome.platformMediaId !== undefined ? { platform_media_id: outcome.platformMediaId } : {}),
          last_error: null,
          // Taking the row to publish it moved this. Back to when the platform got the video, so a
          // slow post isn't mistaken for a later retry in its group's summary.
          ...(claim.taken() ? { ig_container_created_at: igPost.ig_container_created_at } : {}),
        }, recheckIsHarmless ? null : { fromStatus: held }, onlyFrom);
        if (!saved) return;
        igProcessingResults.push({ id: igPost.id, ok: true, platformPostId: outcome.platformPostId });
        await notifyPosted(igPost);
        await clearReconnectFlag(igPost.platform_account_id);
        await cleanUpAfterProcessing(igPost, DEFAULT_BUCKET);
      } catch (e: any) {
        // The row already says what happened; only an email or the file cleanup went wrong.
        console.error(`[worker] after checking ${provider} post ${igPost.id}:`, e?.message);
      }
    };
    if (igPosts.length > 0) {
      const mayStart = () => Date.now() - startedAt < CHECK_PHASE_MS;
      checksDone = runLimited(igPosts, { limit: CONCURRENCY, keysOf: lanesOf, mayStart, busy: busyLanes }, checkOne).then((unchecked) => {
        if (unchecked.length === 0) return;
        stoppedEarly = true;
        left += unchecked.length;
      });
      // Usually over in seconds. When not, the due posts go ahead and the last checks finish meanwhile.
      let ceiling: ReturnType<typeof setTimeout> | undefined;
      await Promise.race([checksDone, new Promise<void>((resolve) => { ceiling = setTimeout(resolve, CHECK_PHASE_MS); })]);
      clearTimeout(ceiling);
    }
  }

  const statuses = retryFailed ? ["scheduled", "failed"] : ["scheduled"];

  // Posts whose AI Clips video is still rendering can't go out yet; leave them out of the batch
  // so a team with many of them can't hold up everyone else's due posts.
  // A render past its time limit is not left out: its posts are claimed below and fail with a
  // message. Any beyond the first 200 are held back one by one by renderGate, which also keeps
  // this list short enough for a request URL.
  const { data: renderingUploads } = await supabaseAdmin
    .from("uploads")
    .select("id")
    .eq("render_status", "rendering")
    .gt("render_started_at", new Date(Date.now() - RENDER_TIMEOUT_MS).toISOString())
    .limit(200);
  const renderingIds = (renderingUploads ?? []).map((u: { id: string }) => u.id);

  // Pull due posts (or a single post)
  let query = supabaseAdmin
    .from("scheduled_posts")
    .select("*")
    .in("status", statuses)
    .lte("scheduled_for", nowIso);
  // Text posts have no upload, and SQL's "not in" never matches an empty value, so they are named.
  if (renderingIds.length > 0) query = query.or(`upload_id.is.null,upload_id.not.in.(${renderingIds.join(",")})`);
  query = query
    .order("scheduled_for", { ascending: true })
    .limit(DUE_READ_LIMIT);

  if (postId) {
    query = supabaseAdmin
      .from("scheduled_posts")
      .select("*")
      .eq("id", postId)
      .limit(1);
  }

  const { data: duePosts, error } = await query;

  if (error) {
    await checksDone;
    return NextResponse.json(
      { ok: false, error: error.message, processed: 0, results: [] },
      { status: 500 }
    );
  }

  // Housekeeping, after the posts: every fifth minute, and only with time to spare.
  const lookForTikTokIds = async () => {
    if (!timeUp() && new Date().getMinutes() % 5 === 0) await fillTikTokPostIds();
  };
  const budgetReport = () => (stoppedEarly ? { stopped_early: true, left } : {});

  if (!duePosts || duePosts.length === 0) {
    await lookForTikTokIds();
    await checksDone;
    return NextResponse.json({ ok: true, processed: 0, results: [], ...budgetReport() });
  }

  const results: any[] = [];

  // Posts claimed, plus those being looked at that may still turn out not to be.
  let places = 0;
  // Accounts another run is sending on. Their posts wait for the next run.
  const busyElsewhere = new Set<string>();

  const publishDue = async (post: any): Promise<void> => {
    let claimed = false;
    try {
      await publishOne(post, () => { claimed = true; });
    } catch (e: any) {
      // Other posts are being sent at the same time, so one that breaks may not end the run.
      console.error(`[worker] post ${post.id}:`, e?.message);
      results.push({ id: post.id, ok: false, error: e?.message || "Unknown error" });
    } finally {
      if (!claimed) places--;
    }
  };

  const publishOne = async (post: any, onClaimed: () => void): Promise<void> => {
    const debugOut: any = debug ? { post: { ...post } } : undefined;
    const alreadyMoved = post.last_error === DAILY_LIMIT_MOVED_MESSAGE;
    const retriesSoFar = briefRetriesSoFar(post.last_error);
    // Set right before the request that publishes. Until then nothing can be public.
    let sent = false;
    const onPublish = () => { sent = true; };

    // AI Clips can schedule a post before its captioned video exists. Wait for the render;
    // never publish an uncaptioned or missing file.
    if (post.upload_id && (post as any).post_type !== "text") {
      const { data: up, error: upErr } = await supabaseAdmin
        .from("uploads")
        .select("render_status, render_started_at")
        .eq("id", post.upload_id)
        .maybeSingle();
      // Can't tell whether the captions are ready: wait for the next run rather than risk it
      if (upErr || renderGate(up, Date.now()) === "wait") {
        results.push({ id: post.id, ok: true, skipped: true, reason: "waiting_for_render" });
        return;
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

      // Asked to retry failed posts: one the platform already holds is checked on, not sent again,
      // and one that may be live is left for its owner to decide.
      if (post.status === "failed") {
        // An API post no person approved is not retried by this run: its owner's Retry decides.
        if (skippedApproval(post)) {
          results.push({ id: post.id, ok: true, skipped: true, reason: "left_failed" });
          return;
        }
        const maybePosted = mayBeLive(post.last_error);
        const recheck = !maybePosted && retryMode(post) === "recheck";
        if (recheck) {
          await supabaseAdmin
            .from("scheduled_posts")
            .update({ status: "ig_processing", last_error: null, ig_container_created_at: new Date().toISOString() })
            .eq("id", post.id)
            .eq("status", "failed");
        }
        if (recheck || maybePosted) {
          results.push({ id: post.id, ok: true, skipped: true, reason: recheck ? "rechecking" : "may_be_posted" });
          return;
        }
      }

      // One post at a time per platform account, also across runs that overlap.
      if (!postId && post.platform_account_id) {
        const accountId: string = post.platform_account_id;
        if (busyElsewhere.has(accountId) || (await sendingInAnotherRun(accountId))) {
          busyElsewhere.add(accountId);
          results.push({ id: post.id, ok: true, skipped: true, reason: "account_busy" });
          return;
        }
      }

      // ✅ Concurrency-safe claim
      // Only claim if status is in the allowed set (scheduled, and failed if retryFailed), and the
      // post is still due: it may have been moved while this run was busy with earlier posts.
      const claimStatuses = retryFailed ? ["scheduled", "failed"] : ["scheduled"];

      let claimQuery = supabaseAdmin
        .from("scheduled_posts")
        // A new attempt: an upload id left from an earlier one no longer describes this post.
        .update({ status: "posting", last_error: null, ig_container_id: null, ig_container_created_at: new Date().toISOString() })
        .eq("id", post.id)
        .in("status", claimStatuses);
      if (!postId) claimQuery = claimQuery.lte("scheduled_for", nowIso);
      const { data: claimedRows, error: claimErr } = await claimQuery.select("*");

      // The free posts rule refuses this post, and would on every run: say why instead of asking again.
      const refusal = claimErr ? freePostRefusal(claimErr.message) : null;
      if (refusal) {
        await markFailed(post, refusal.error, { from: claimStatuses });
        results.push({ id: post.id, ok: false, error: refusal.error });
        return;
      }
      if (claimErr) {
        // Nothing was sent and the post is still scheduled, so the next run picks it up.
        console.error(`[worker] could not claim post ${post.id}:`, claimErr.message);
        results.push({ id: post.id, ok: false, error: `Failed to claim post: ${claimErr.message}` });
        return;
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
        return;
      }

      // How the row was before the claim (the claim overwrites these; `post` is updated in place).
      const beforeClaim = {
        status: post.status, last_error: post.last_error,
        ig_container_id: post.ig_container_id, ig_container_created_at: post.ig_container_created_at,
      };
      // Publish the row as it is now, including any edit made since the list was read.
      Object.assign(post, claimedRows[0]);

      onClaimed();

      // An API post that skipped approval goes out on its own only while that is still allowed;
      // otherwise it waits for a person (or, on a retryFailed run, stays failed). Website rows and
      // approved rows always continue (no query).
      const atClaim = await approvalAtClaim(post, beforeClaim, retryFailed);
      if (atClaim !== "publish") {
        results.push({ id: post.id, ok: true, skipped: true, reason: atClaim, ...(debugOut ? { debug: debugOut } : {}) });
        return;
      }

      if (await planEndedFor(post)) throw new Error(PLAN_ENDED_MESSAGE);

      // A render that failed or hung fails the post, through the normal failure path below.
      if (post.upload_id && (post as any).post_type !== "text") {
        const { data: up } = await supabaseAdmin
          .from("uploads")
          .select("render_status, render_started_at")
          .eq("id", post.upload_id)
          .maybeSingle();
        const gate = renderGate(up, Date.now());
        if (gate === "fail") throw new Error(RENDER_FAILED_MESSAGE);
        // Somebody retried the render since the check before the claim: back to waiting for it.
        if (gate === "wait") {
          const { error } = await supabaseAdmin
            .from("scheduled_posts")
            .update({ status: "scheduled", last_error: beforeClaim.status === "scheduled" ? beforeClaim.last_error : null })
            .eq("id", post.id)
            .eq("status", "posting");
          if (error) throw readFailed("this post's video", error.message);
          results.push({ id: post.id, ok: true, skipped: true, reason: "waiting_for_render" });
          return;
        }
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

        if (uploadBaseErr) throw readFailed("this post's video", uploadBaseErr.message);
        if (!uploadBase) {
          throw new Error(`Upload row not found for upload_id=${post.upload_id}`);
        }
        if ((uploadBase.team_id || uploadBase.user_id) && !sameOwner(post, uploadBase)) {
          throw new Error("This post's video belongs to a different team, so it wasn't published.");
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

      // Load the platform account. A post without one is never sent through another account of the
      // team: disconnecting an account clears it from its posts, and nothing on the post tells
      // that apart from one saved without an account.
      const acctQ = supabaseAdmin
        .from("platform_accounts")
        .select("id, refresh_token, access_token, expiry, platform_user_id, page_id, page_access_token, ig_user_id, team_id, user_id");
      let acct: any = null;
      let acctErr: { message: string } | null = null;
      if (post.platform_account_id) {
        ({ data: acct, error: acctErr } = await acctQ.eq("id", post.platform_account_id).maybeSingle());
      } else {
        const { data: rows, error } = await acctQ.eq("team_id", post.team_id).eq("provider", provider).limit(1);
        acctErr = error;
        // With no account at all, the "not connected" error below says what to do.
        if (rows && rows.length > 0) throw new Error(ACCOUNT_REMOVED_MESSAGE);
      }
      if (acct && !sameOwner(post, acct)) throw new Error(ACCOUNT_NOT_IN_TEAM_MESSAGE);

      if (acctErr) throw readFailed("this post's account", acctErr.message);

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

        const fullText = textPostBody(textContent);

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
            onPublish,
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
            onPublish,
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
            onPublish,
            onSession: (next) => saveBlueskyTokens(acct, next),
          });
          await saveBlueskyTokens(acct, bskyResult);
          platformPostId = bskyResult.uri;

        } else if (provider === "x") {
          if (!acct.access_token || !acct.refresh_token) {
            throw new Error("X account not configured. Please reconnect your X account.");
          }
          const xSettings = ((post as any).x_settings ?? {}) as any;
          const xResult = await postTextToX({
            platformAccountId: acct.id,
            refreshToken: acct.refresh_token,
            accessToken: acct.access_token,
            expiresAt: acct.expiry || null,
            text: fullText,
            postFields: xExtras(xSettings),
            onPublish,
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
        const ttCaption = joinCaption(
          ttSettings.title_override || post.title,
          ttSettings.description_override ?? post.description
        );

        const tt = await uploadSupabaseVideoToTikTok({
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
          onPublish,
        });
        // TikTok processes asynchronously — store publish_id and poll on next worker ticks
        await saveProcessing(post.id, tt.publishId);
        results.push({ id: post.id, ok: true, status: "ig_processing", publishId: tt.publishId });
        return;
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
          title: fbSettings.title_override || publishableTitle(post.title),
          description: fbSettings.description_override ?? post.description ?? "",
          onPublish,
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
          caption: joinCaption(post.title, post.description),
          mediaType,
          extraParams: instagramContainerExtras(igSettings, mediaType, igSendThumbnail),
        };

        if (igSendThumbnail) {
          igContainerArgs.thumbnailBucket = bucket;
          igContainerArgs.thumbnailPath = post.thumbnail_path;
        }

        const { containerId } = await createInstagramContainer(igContainerArgs);

        await saveProcessing(post.id, containerId);

        results.push({ id: post.id, ok: true, igProcessing: true, containerId });
        return; // Skip the "mark posted" step below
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
            caption: bskySettings.description_override || joinCaption(post.title, post.description),
            ...blueskyExtras(bskySettings),
            onPublish,
            onSession: (next) => saveBlueskyTokens(acct, next),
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
            onSession: (next) => saveBlueskyTokens(acct, next),
          });
          await saveBlueskyTokens(acct, bskyJob);

          await saveProcessing(post.id, bskyJob.jobId);

          results.push({ id: post.id, ok: true, status: "bsky_processing", jobId: bskyJob.jobId });
          return; // Skip the "mark posted" step below
        }
      } else if (provider === "linkedin") {
        if (!acct.access_token || !acct.platform_user_id) {
          throw new Error("LinkedIn account not configured. Please reconnect your LinkedIn account.");
        }

        const liSettings = (post.linkedin_settings ?? {}) as any;
        const liTitle = liSettings.title_override || publishableTitle(post.title);
        const liDescription = liSettings.description_override ?? post.description ?? "";
        const liArgs: any = {
          userId: post.user_id,
          platformAccountId: acct.id,
          accessToken: acct.access_token,
          personUrn: `urn:li:person:${acct.platform_user_id}`,
          bucket,
          storagePath,
          // LinkedIn needs some text on a post.
          title: liTitle || (liDescription ? "" : "New video"),
          description: liDescription,
          ...linkedinExtras(liSettings),
          onPublish,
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

        // Upload only: X processes the video, and a later run makes the post.
        const { mediaId } = await startXVideo({
          platformAccountId: acct.id,
          accessToken: acct.access_token,
          refreshToken: acct.refresh_token,
          expiresAt: acct.expiry,
          bucket,
          storagePath,
        });
        await saveProcessing(post.id, mediaId);
        results.push({ id: post.id, ok: true, status: "x_processing", mediaId });
        return;
      } else if (provider === "pinterest") {
        if (!acct.access_token) {
          throw new Error("Pinterest account not configured. Please reconnect your Pinterest account.");
        }
        const ptSettings = ((post as any).pinterest_settings ?? {}) as any;
        if (!ptSettings.board_id) throw new Error("No Pinterest board selected for this post.");
        // Upload only: Pinterest processes the video, and a later run makes the Pin.
        const { mediaId } = await startPinterestVideo({ accessToken: acct.access_token, bucket, storagePath });
        await saveProcessing(post.id, mediaId);
        results.push({ id: post.id, ok: true, status: "pinterest_processing", mediaId });
        return;
      } else if (provider === "snapchat") {
        if (!acct.access_token || !acct.platform_user_id) {
          throw new Error("Snapchat account not configured.");
        }
        const scSettings = ((post as any).snapchat_settings ?? {}) as any;
        onPublish();
        const sc = await uploadToSnapchat({
          accessToken: acct.access_token,
          snapchatUserId: acct.platform_user_id,
          bucket,
          storagePath,
          caption: joinCaption(post.title, post.description),
          postType: scSettings.post_type || "spotlight",
        });
        platformPostId = sc.platform_post_id;
      } else {
        // YouTube (default)
        const yts = (post.youtube_settings ?? {}) as any;
        const ytArgs: any = {
          platformAccountId: acct.id,
          refreshToken: acct.refresh_token,
          bucket,
          storagePath,
          title: post.title || "Untitled Clip",
          description: post.description ?? "",
          privacyStatus: (["private", "unlisted", "public"].includes(post.privacy_status ?? "")
            ? post.privacy_status
            : "private") as any,
          categoryId: CATEGORY_IDS[yts.category] || undefined,
          madeForKids: yts.made_for_kids ?? false,
          embeddable: yts.allow_embedding ?? true,
          notifySubscribers: yts.notify_subscribers ?? true,
          publicStatsViewable: yts.public_stats_viewable ?? true,
          onPublish,
        };

        const ytExtras = youtubeExtras(yts);
        ytArgs.extraSnippet = ytExtras.snippet;
        ytArgs.extraStatus = ytExtras.status;
        ytArgs.extraParts = ytExtras.extraParts;
        if (typeof yts.playlist_id === "string" && yts.playlist_id) ytArgs.playlistId = yts.playlist_id;

        // A Short's thumbnail is set later, once YouTube has processed it (checkYouTube).
        if (post.thumbnail_path && !yts.is_short) {
          ytArgs.thumbnailBucket = bucket;
          ytArgs.thumbnailPath = post.thumbnail_path;
        }

        const yt = await uploadSupabaseVideoToYouTube(ytArgs);

        // YouTube can still reject a video after taking it, so later runs check until it is accepted.
        await saveProcessing(post.id, yt.youtubeVideoId);
        results.push({ id: post.id, ok: true, status: "yt_processing", youtubeVideoId: yt.youtubeVideoId });
        return;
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
        return;
      }

      // Email notification (awaited to ensure delivery before response)
      await notifyPosted(post);
      await clearReconnectFlag(post.platform_account_id);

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
      let message = e?.message || "Unknown error";

      // All customers share one daily YouTube allowance, and nothing was uploaded: wait for the
      // reset (once; a second time in a row fails). Spread over an hour so they don't all come back
      // in the same minute.
      if ((post.provider || "youtube") === "youtube" && isYouTubeDailyLimit(message)) {
        if (!alreadyMoved) {
          const waitUntil = new Date(nextPacificMidnight(Date.now()) + (5 + Math.random() * 55) * 60_000).toISOString();
          const { data: moved, error: moveErr } = await supabaseAdmin
            .from("scheduled_posts")
            .update({ status: "scheduled", scheduled_for: waitUntil, last_error: DAILY_LIMIT_MOVED_MESSAGE })
            .eq("id", post.id)
            .eq("status", "posting")
            .select("id");
          if (!moveErr && moved && moved.length > 0) {
            console.error(`[youtube-daily-limit] post ${post.id} moved to ${waitUntil}`);
            results.push({ id: post.id, ok: false, moved_to: waitUntil, error: message });
            return;
          }
        }
        message = DAILY_LIMIT_FAILED_MESSAGE;
      }

      // TikTok takes 6 posts a minute per account and says to wait and try again: a clear no.
      const tooSoon = post.provider === "tiktok" && /^TikTok upload init failed: 429\b/.test(message);

      if (sent && !tooSoon) {
        // The request that publishes went out and its answer was lost: never send it again unasked.
        if (outcomeUnknown(message)) {
          console.error(`[worker] ${post.provider} post ${post.id} may be live:`, message);
          message = MAYBE_POSTED_MSG;
        }
      } else if ((e?.brief === true || isBriefError(message)) && retriesSoFar < BRIEF_RETRIES) {
        // Nothing was published and the problem is likely to pass: the next run tries again.
        const { data: waiting, error: waitErr } = await supabaseAdmin
          .from("scheduled_posts")
          .update({ status: "scheduled", last_error: briefRetryMessage(retriesSoFar + 1) })
          .eq("id", post.id)
          .eq("status", "posting")
          .select("id");
        if (!waitErr && waiting && waiting.length > 0) {
          console.error(`[worker] post ${post.id} will be tried again (${retriesSoFar + 1} of ${BRIEF_RETRIES}):`, message);
          results.push({ id: post.id, ok: false, trying_again: retriesSoFar + 1, error: message });
          return;
        }
      }

      // Only while the post is still this run's: one already saved as posted or processing stays so.
      await markFailed(post, message, { from: ["posting"] });

      const badResult: any = { id: post.id, ok: false, error: message };
      if (debugOut) badResult.debug = debugOut;

      results.push(badResult);
    }
  };

  // Before any claim: past the deadline, the rest stay as they are for the next run.
  let deadlinePassed = false;
  const mayStart = () => {
    if (places >= MAX_BATCH) return false;
    if (timeUp()) {
      deadlinePassed = true;
      return false;
    }
    places++;
    return true;
  };
  const notStarted = await runLimited(fairOrder(duePosts as any[]), { limit: CONCURRENCY, keysOf: lanesOf, mayStart, busy: busyLanes }, publishDue);
  if (deadlinePassed && notStarted.length > 0) {
    stoppedEarly = true;
    left += notStarted.length;
  }

  await lookForTikTokIds();
  await checksDone;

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
