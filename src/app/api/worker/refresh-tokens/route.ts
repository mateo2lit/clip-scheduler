import { NextResponse } from "next/server";
import { supabaseAdmin, maintainSavedLogins } from "@/lib/supabaseAdmin";
import { refreshFacebookToken } from "@/lib/facebook";
import { refreshInstagramToken } from "@/lib/instagram";
import { getXAccessToken } from "@/lib/x";
import { freshAccountToken, type TokenRefresher } from "@/lib/freshAccountToken";
import { refreshLinkedInToken } from "@/lib/linkedin";
import {
  refreshBlueskySession,
  resolveBlueskyPdsServiceUrl,
} from "@/lib/blueskyUpload";
import { refreshPinterestToken } from "@/lib/pinterest";
import { maybeSendReconnectEmail } from "@/lib/reconnectNotice";
import { alertNightlyJob } from "@/lib/nightlyJobAlert";
import { isReconnectError, removeUploadFile } from "@/lib/postingRules";
import { getWorkerSecret, getCronSecret } from "@/lib/workerSecret";
import { runApiCleanup } from "@/lib/services/apiCleanup";

function isHardReconnectError(message: string): boolean {
  const m = (message || "").toLowerCase();
  return (
    isReconnectError(m) ||
    m.includes("revoked") ||
    m.includes("expired") ||
    m.includes("invalid_token") ||
    m.includes("invalid_grant") ||
    m.includes("oauthexception") ||
    m.includes("needs to reconnect") ||
    m.includes("no usable") ||
    m.includes("401")
  );
}

export const runtime = "nodejs";
export const maxDuration = 300;

/**
 * Saves an account's renewed tokens, trying a second time after a short wait. Throws when they
 * could not be saved, so the account is reported as failed: several platforms have already
 * replaced the old token by then. The wording must not match isHardReconnectError.
 */
async function saveAccount(id: string, patch: Record<string, unknown>) {
  const save = async () => (await supabaseAdmin.from("platform_accounts").update(patch).eq("id", id)).error;
  if (!(await save())) return;
  await new Promise((resolve) => setTimeout(resolve, 500));
  const error = await save();
  if (!error) return;
  console.error(`[refresh-tokens] saving account ${id} failed:`, error.message);
  throw new Error("Refreshed but could not save the new token");
}

function requireWorkerAuth(req: Request) {
  const workerSecret = getWorkerSecret();
  if (!workerSecret) throw new Error("WORKER_SECRET is not configured");

  const token = new URL(req.url).searchParams.get("token");
  const authHeader = req.headers.get("authorization") || req.headers.get("Authorization") || "";
  const bearer = authHeader.toLowerCase().startsWith("bearer ") ? authHeader.slice(7).trim() : "";
  const provided = bearer || token?.trim() || "";

  const cronSecret = getCronSecret();
  const valid = provided === workerSecret || (cronSecret && provided === cronSecret);
  if (!valid) throw new Error("Unauthorized worker request");
}

/** Uploads read per page of the nightly scan (under PostgREST's 1,000-row cap). */
const CLEANUP_UPLOAD_PAGE = 500;
/** Upload ids per scheduled_posts lookup. */
const CLEANUP_POSTS_CHUNK = 100;
/** PostgREST's row cap for one select. */
const CLEANUP_ROW_CAP = 1000;
/** No new page or chunk of the storage cleanup starts after this long into the run (maxDuration is 300 s). */
const STORAGE_CLEANUP_DEADLINE_MS = 240_000;

/** A failed post keeps its video this long after its scheduled time, so Retry still works. */
const FAILED_POST_KEEPS_FILE_MS = 30 * 24 * 60 * 60 * 1000;

type StorageCleanupReport = {
  uploads_checked: number;
  /** Files due for deletion and their size. They are only deleted when NIGHTLY_FILE_CLEANUP is "on". */
  files_due: number;
  bytes_due: number;
  files_deleted: number;
  stopped_early: boolean;
  errors: number;
};

/**
 * The storage cleanups: the 7-day safety net for uploads whose posts are all finished (it only
 * counts unless NIGHTLY_FILE_CLEANUP is "on"), and orphaned AI Clips audio chunks. `startedAt` is
 * when the run began. Never throws.
 */
async function runStorageCleanup(startedAt: number): Promise<StorageCleanupReport> {
  const report: StorageCleanupReport = { uploads_checked: 0, files_due: 0, bytes_due: 0, files_deleted: 0, stopped_early: false, errors: 0 };
  const deleteFiles = (process.env.NIGHTLY_FILE_CLEANUP ?? "").trim() === "on";
  const timeUp = () => {
    if (Date.now() - startedAt < STORAGE_CLEANUP_DEADLINE_MS) return false;
    report.stopped_early = true;
    return true;
  };

  // ── 7-day storage cleanup safety net ────────────────────────────────────────
  // Deletes files for uploads where every scheduled_post is in a terminal state
  // and a post's scheduled_for is older than 7 days, or 30 days for a failed post.
  // This catches files that were never cleaned up (e.g., a post that permanently failed).
  // Walks only uploads whose file is still there (storage_deleted = false), in id order, a page at
  // a time, so files already cleaned can't crowd out newer ones. An upload with no posts at all is
  // left to the API cleanup's own rule.
  try {
    const DEFAULT_BUCKET = process.env.UPLOADS_BUCKET || "uploads";
    const sevenDaysAgoMs = Date.now() - 7 * 24 * 60 * 60 * 1000;
    const failedCutoffMs = Date.now() - FAILED_POST_KEEPS_FILE_MS;

    // The scheduled_posts rows (status, scheduled_for) of these uploads, or null if they can't all be read.
    const postsOf = async (ids: string[]): Promise<Map<string, any[]> | null> => {
      const { data, error } = await supabaseAdmin
        .from("scheduled_posts")
        .select("upload_id, status, scheduled_for")
        .in("upload_id", ids)
        .limit(CLEANUP_ROW_CAP);
      if (error || !data || data.length >= CLEANUP_ROW_CAP) return null;
      const byUpload = new Map<string, any[]>(ids.map((id) => [id, []]));
      for (const p of data as any[]) byUpload.get(p.upload_id)?.push(p);
      return byUpload;
    };

    // True when nothing can still need the file: at least one post, and every one finished...
    const isDue = (posts: any[]) =>
      posts.length > 0 &&
      posts.every((p: any) => ["posted", "failed"].includes(p.status)) &&
      // ...one of them scheduled more than 7 days ago...
      posts.some((p: any) => p.scheduled_for && Date.parse(p.scheduled_for) < sevenDaysAgoMs) &&
      // ...and none a failed post that could still be retried (no date counts as recent).
      !posts.some((p: any) => p.status === "failed" && !(Date.parse(p.scheduled_for ?? "") < failedCutoffMs));

    let lastId: string | null = null;
    pages: for (;;) {
      if (timeUp()) break;
      // Keyset paging (id > last id seen): a page's own deletions can't shift the next page.
      let pageQuery = supabaseAdmin
        .from("uploads")
        // Every column: naming one the table doesn't have fails the whole read.
        .select("*")
        .eq("storage_deleted", false);
      if (lastId) pageQuery = pageQuery.gt("id", lastId);
      const { data: page, error: pageErr } = await pageQuery.order("id", { ascending: true }).limit(CLEANUP_UPLOAD_PAGE);
      if (pageErr || !page) {
        report.errors += 1;
        break;
      }
      if (page.length === 0) break;
      lastId = (page[page.length - 1] as any).id;
      report.uploads_checked += page.length;

      for (let i = 0; i < page.length; i += CLEANUP_POSTS_CHUNK) {
        if (timeUp()) break pages;
        const part = page.slice(i, i + CLEANUP_POSTS_CHUNK) as any[];
        let byUpload = await postsOf(part.map((u) => u.id));
        if (!byUpload) {
          // Too many rows (or a failed read) for the chunk: ask per upload; one that still can't be read is skipped.
          byUpload = new Map();
          for (const u of part) {
            const one = await postsOf([u.id]);
            if (one) byUpload.set(u.id, one.get(u.id)!);
            else report.errors += 1;
          }
        }

        for (const upload of part) {
          const allPosts = byUpload.get(upload.id);
          if (!allPosts || !isDue(allPosts)) continue;

          const pathCol = ["file_path", "storage_path", "path", "object_path"].find(
            (k) => typeof upload[k] === "string" && upload[k].trim()
          );
          if (!pathCol) continue;

          const storagePath = upload[pathCol];
          const bucket = upload.bucket?.trim() || DEFAULT_BUCKET;
          report.files_due += 1;
          report.bytes_due += Number(upload.file_size) || 0;
          if (!deleteFiles) continue;

          // A post can have been added since the list was read, so it is asked again before the file goes.
          let needed = false;
          const stillDue = async () => {
            const now = (await postsOf([upload.id]))?.get(upload.id);
            needed = !!now && !isDue(now);
            return !!now && !needed;
          };
          if (await removeUploadFile(supabaseAdmin, { id: upload.id, bucket, path: storagePath }, stillDue)) report.files_deleted += 1;
          else if (!needed) report.errors += 1; // Still there: tried again tomorrow
        }
      }
      if (page.length < CLEANUP_UPLOAD_PAGE) break;
    }
  } catch {
    // Non-fatal — don't let cleanup failure affect the token refresh response
    report.errors += 1;
  }

  // Close abandoned browser transfers independently of the cleanup below.
  const sourceCutoff = new Date(Date.now() - 24 * 3600_000).toISOString();
  try {
    await supabaseAdmin.from("ai_clip_jobs")
      .update({status:"failed", error:"The upload stopped. Please start again."})
      .or("status.eq.pending,and(processing_path.eq.large,status.eq.uploading)").lt("updated_at",sourceCutoff);
  } catch { /* Try again on the next run. */ }

  // Retry the worker's temporary source cleanup. A completed project uses
  // result_upload_ids for playback, rendering and posting. Keep the source
  // if the result wasn't saved or any upload still points to the object.
  try {
    const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
    const {data, error} = await supabaseAdmin.from("ai_clip_jobs")
      .select("id,team_id,status,source_file_path,source_url,result_upload_ids")
      .eq("processing_path","small").eq("source_bucket","clips")
      .in("status",["failed","done"]).neq("source_file_path","")
      .lt("updated_at",sourceCutoff).order("updated_at").limit(500);
    if (error || !data) throw new Error("Couldn't check temporary sources.");
    const candidates = data.filter(j => uuid.test(j.id) && uuid.test(j.team_id) && !j.source_url &&
      j.source_file_path === j.team_id+"/ai_source_"+j.id+".mp4" &&
      (j.status === "failed" || (Array.isArray(j.result_upload_ids) && j.result_upload_ids.length > 0)));
    for (let i=0; i<candidates.length && !timeUp(); i+=40) {
      const batch = candidates.slice(i,i+40);
      const {data: references, error: lookupError} = await supabaseAdmin.from("uploads")
        .select("file_path").eq("bucket","clips").in("file_path",batch.map(j=>j.source_file_path));
      if (lookupError || !references || references.length >= CLEANUP_ROW_CAP) { report.errors++; continue; }
      const used = new Set(references.map(row=>row.file_path));
      const stale = batch.filter(j=>!used.has(j.source_file_path));
      if (!stale.length) continue;
      const paths = stale.map(j=>j.source_file_path);
      const {error: removeError} = await supabaseAdmin.storage.from("clips").remove(paths);
      if (removeError) { report.errors++; continue; }
      const {error: markError} = await supabaseAdmin.from("ai_clip_jobs").update({source_file_path:""})
        .in("id",stale.map(j=>j.id)).in("source_file_path",paths)
        .eq("processing_path","small").eq("source_bucket","clips")
        .in("status",["failed","done"]).lt("updated_at",sourceCutoff);
      if (markError) report.errors++;
    }
  } catch { report.errors++; }

  // Cleanup orphaned ai_audio_chunks/* (large-path audio chunks from failed/abandoned jobs)
  try {
    const cutoff = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();

    // Find chunk rows older than 24h whose parent job is in a terminal state
    const { data: orphans } = await supabaseAdmin
      .from("ai_clip_audio_chunks")
      .select("id, job_id, storage_path, ai_clip_jobs!inner(status)")
      .lt("created_at", cutoff)
      .in("ai_clip_jobs.status", ["failed", "done"])
      .limit(500);

    if (orphans?.length) {
      const paths = orphans.map((r) => r.storage_path);
      const { error: removeErr } = await supabaseAdmin.storage.from("clips").remove(paths);
      if (removeErr) {
        report.errors += 1; // These rows hold the only record of the paths, so keep them
      } else {
        await supabaseAdmin
          .from("ai_clip_audio_chunks")
          .delete()
          .in("id", orphans.map((r) => r.id));
      }
    }
  } catch {
    // Non-fatal — don't let cleanup failure affect the token refresh response
  }
  return report;
}

/**
 * Refresh Facebook, Instagram, X, LinkedIn, and Bluesky tokens.
 * Facebook/Instagram/X/LinkedIn refresh when expiry is within 7 days OR null/missing.
 * Bluesky refreshes on every run (atproto access JWTs expire in ~2 hours; refreshJwt
 * lasts ~90 days and is the only thing we can extend without a full reconnect).
 * Should run daily via GitHub Actions (.github/workflows/refresh-tokens.yml).
 */
async function runRefresh() {
  const startedAt = Date.now();

  // API cleanup first (expired approvals, unfinished upload tickets, unused API uploads, old rate/
  // idempotency/audit rows), so a long token refresh can't crowd it out. Each of its steps catches
  // its own failure; this guard is for anything else.
  let apiCleanup: unknown;
  try {
    apiCleanup = await runApiCleanup();
  } catch {
    console.error("[api-cleanup] failed");
    apiCleanup = { errors: ["api_cleanup"] };
  }

  // No account ids or raw platform answers here: the backup workflow prints this in its log.
  const results: any[] = [];

  const sevenDaysFromNow = Date.now() + 7 * 24 * 60 * 60 * 1000;

  const { data: accounts, error } = await supabaseAdmin
    .from("platform_accounts")
    .select(
      "id, provider, expiry, team_id, platform_user_id, page_id, last_reconnect_email_at"
    )
    .in("provider", ["facebook", "instagram", "x", "linkedin", "bluesky", "pinterest"])
    .order("expiry", { ascending: true, nullsFirst: true });

  // The storage cleanup does not depend on the accounts, so these early answers still run it.
  if (error) {
    console.error("[nightly-job-problem] refresh-tokens: accounts not read:", error.message);
    await alertNightlyJob({ job: "refresh-tokens", problem: "The connected accounts could not be read, so no login was renewed." });
    const storageCleanup = await runStorageCleanup(startedAt);
    return NextResponse.json({ ok: false, error: error.message, storage_cleanup: storageCleanup, api_cleanup: apiCleanup }, { status: 500 });
  }

  if (!accounts || accounts.length === 0) {
    const storageCleanup = await runStorageCleanup(startedAt);
    return NextResponse.json({ ok: true, message: "No accounts to refresh", refreshed: 0, results: [], storage_cleanup: storageCleanup, api_cleanup: apiCleanup });
  }

  // Filter: Bluesky always refreshes; everyone else only when expiring soon or missing expiry.
  const due = accounts.filter((a) => {
    if (a.provider === "bluesky") return true;
    if (!a.expiry) return true;
    return new Date(a.expiry).getTime() < sevenDaysFromNow;
  }).map((a) => ({ ...a, access_token: null as string | null, refresh_token: null as string | null }));

  let unreadable = 0;
  for (const acct of due) {
    try {
      // Each login is read just before its renewal: a post may have replaced it since the list was
      // read, and one that can't be opened must not stop the others.
      const { data: login, error: loginError } = await supabaseAdmin
        .from("platform_accounts")
        .select("access_token, refresh_token")
        .eq("id", acct.id)
        .maybeSingle();
      if (loginError) {
        if (loginError.code === "saved_login") unreadable += 1;
        throw new Error("Could not read the saved login");
      }
      if (!login) continue; // disconnected in the meantime
      Object.assign(acct, login);

      let newToken: string;
      let newExpiry: string;

      if (acct.provider === "facebook") {
        const token = acct.access_token || acct.refresh_token;
        if (!token) throw new Error("No token to refresh");

        const refreshed = await refreshFacebookToken(token);
        newToken = refreshed.access_token;
        // Facebook's fb_exchange_token sometimes omits expires_in for already-long-lived
        // tokens; default to 60 days (the standard long-lived token lifetime).
        newExpiry = new Date(Date.now() + (refreshed.expires_in || 5184000) * 1000).toISOString();

        // Also refresh the page access token by re-fetching pages
        const { getFacebookUserPages } = await import("@/lib/facebook");
        const pages = await getFacebookUserPages(newToken);

        const updateData: any = {
          access_token: newToken,
          refresh_token: newToken,
          expiry: newExpiry,
          updated_at: new Date().toISOString(),
        };

        // Each row is one Page, and one person can manage several, so take this Page's own
        // token. (Taking pages[0] gave every row the first Page's token, which broke posting
        // to the others.) If the Page is no longer in the list, its token is left alone.
        const pageId = acct.page_id || acct.platform_user_id;
        const page = pages.find((p) => p.id === pageId);
        if (page?.access_token) {
          updateData.page_access_token = page.access_token;
        }

        await saveAccount(acct.id, updateData);
      } else if (acct.provider === "instagram") {
        const token = acct.access_token;
        if (!token) throw new Error("No token to refresh");

        const refreshed = await refreshInstagramToken(token);
        newToken = refreshed.access_token;
        newExpiry = new Date(Date.now() + (refreshed.expires_in || 5184000) * 1000).toISOString();

        await saveAccount(acct.id, {
          access_token: newToken,
          refresh_token: newToken,
          expiry: newExpiry,
          updated_at: new Date().toISOString(),
        });
      } else if (acct.provider === "x" || acct.provider === "bluesky") {
        if (!acct.refresh_token) throw new Error("No refresh_token to refresh");

        const renewBluesky: TokenRefresher = async ({ refreshToken }) => {
          const did = acct.platform_user_id || "";
          const serviceUrl = did ? await resolveBlueskyPdsServiceUrl(did) : "https://bsky.social";
          const session = await refreshBlueskySession(serviceUrl, refreshToken);
          return { accessToken: session.accessJwt, refreshToken: session.refreshJwt };
        };
        // Their refresh tokens are replaced by each renewal, and a post may renew this login at the
        // same moment, so this never saves over a newer pair. It saves the renewed pair itself.
        const token = await freshAccountToken(supabaseAdmin, acct, acct.provider === "x" ? getXAccessToken : renewBluesky);
        const { data: savedRow, error: readError } = await supabaseAdmin
          .from("platform_accounts")
          .select("access_token, refresh_token")
          .eq("id", acct.id)
          .maybeSingle();
        // Still the old pair: not saved. Another pair is a newer login, saved by somebody else.
        if (!readError && savedRow && savedRow.access_token !== token && savedRow.refresh_token === acct.refresh_token) throw new Error("Refreshed but could not save the new token");
      } else if (acct.provider === "linkedin") {
        const refreshTokenStored = acct.refresh_token;
        if (!refreshTokenStored || refreshTokenStored === acct.access_token) {
          // Pre-fix accounts stored the access_token in the refresh_token slot.
          // The LinkedIn refresh endpoint will reject it; surface a clear reconnect signal.
          throw new Error(
            "No usable LinkedIn refresh_token on file — user needs to reconnect (or the LinkedIn app lacks the Refresh Tokens product)"
          );
        }

        const refreshed = await refreshLinkedInToken(refreshTokenStored);
        newToken = refreshed.access_token;
        newExpiry = new Date(Date.now() + (refreshed.expires_in || 5184000) * 1000).toISOString();

        await saveAccount(acct.id, {
          access_token: newToken,
          // LinkedIn rotates refresh tokens; keep old one if a new one wasn't issued.
          refresh_token: refreshed.refresh_token || refreshTokenStored,
          expiry: newExpiry,
          updated_at: new Date().toISOString(),
        });
      } else if (acct.provider === "pinterest") {
          const token = acct.refresh_token ?? acct.access_token;
          if (!token) throw new Error("No token to refresh");

          const refreshed = await refreshPinterestToken(token);
          newToken = refreshed.access_token;
          newExpiry = new Date(Date.now() + (refreshed.expires_in || 2592000) * 1000).toISOString();

          await saveAccount(acct.id, {
            access_token: newToken,
            refresh_token: refreshed.refresh_token,
            expiry: newExpiry,
            updated_at: new Date().toISOString(),
          });
      } else {
        continue;
      }

      // Successful refresh — clear any prior throttle timestamp so a future
      // re-break gets emailed promptly instead of being suppressed for 24h.
      if ((acct as any).last_reconnect_email_at) {
        await supabaseAdmin
          .from("platform_accounts")
          .update({ last_reconnect_email_at: null })
          .eq("id", acct.id);
      }

      results.push({ provider: acct.provider, ok: true });
    } catch (e: any) {
      const message = e?.message || "Unknown error";
      console.error(`[refresh-tokens] ${acct.provider} account ${acct.id}:`, message);
      results.push({ provider: acct.provider, ok: false, error: `${message.split(/[:{]/)[0].trim().slice(0, 80)}` });

      if (isHardReconnectError(message)) {
        try {
          await maybeSendReconnectEmail({
            id: acct.id,
            provider: acct.provider,
            team_id: (acct as any).team_id,
            last_reconnect_email_at: (acct as any).last_reconnect_email_at,
          });
        } catch (mailErr) {
          console.error("Reconnect email dispatch failed:", mailErr);
        }
      }
    }
  }

  const storageCleanup = await runStorageCleanup(startedAt);

  // One dead login is that customer's to fix (they get an email); most of them failing means the
  // job itself is broken, and it must not answer "ok".
  const failed = results.filter((r) => !r.ok).length;
  const jobBroken = failed >= 3 && failed > results.length / 2;
  if (jobBroken || storageCleanup.errors > 0) {
    console.error(`[nightly-job-problem] refresh-tokens: ${failed} of ${results.length} refreshes failed, ${storageCleanup.errors} cleanup errors`);
  }
  if (unreadable > 0) {
    await alertNightlyJob({
      job: "refresh-tokens",
      problem: `${unreadable} saved ${unreadable === 1 ? "login" : "logins"} could not be opened with the current SOCIAL_LOGIN_KEY, so posts to those accounts fail. The key was probably changed.`,
    });
  } else if (jobBroken) {
    const platforms = [...new Set(results.map((r) => r.provider as string))].map((provider) => {
      const tried = results.filter((r) => r.provider === provider);
      return { provider, tried: tried.length, failed: tried.filter((r) => !r.ok).length };
    });
    await alertNightlyJob({
      job: "refresh-tokens",
      problem: `${failed} of ${results.length} logins could not be renewed. Until this is fixed, connected accounts will stop working as their logins run out.`,
      platforms,
    });
  }

  return NextResponse.json({
    ok: !jobBroken,
    refreshed: results.length - failed,
    failed,
    results,
    storage_cleanup: storageCleanup,
    api_cleanup: apiCleanup,
  });
}

async function handle(req: Request) {
  try {
    requireWorkerAuth(req);
  } catch (e: any) {
    return NextResponse.json({ ok: false, error: e?.message || "Unknown error" }, { status: 500 });
  }
  try {
    const response = await runRefresh();
    // Going back to plain logins must work above all on a night when most renewals fail.
    const mayRun = response.ok || process.env.SOCIAL_LOGIN_MODE === "restore";
    if (mayRun && process.env.SOCIAL_LOGIN_BATCH === "on" && process.env.VERCEL_ENV === "production") {
      try {
        const counts = await maintainSavedLogins();
        if (counts) console.info("[login maintenance]", counts.changed, counts.skipped);
      } catch {
        console.error("[login maintenance] batch incomplete");
        await alertNightlyJob({ job: "refresh-tokens", problem: "Saved login maintenance could not finish. Check the configuration and migration." });
      }
    }
    return response;
  } catch (e: any) {
    console.error("[nightly-job-problem] refresh-tokens stopped:", e?.message);
    await alertNightlyJob({ job: "refresh-tokens", problem: "It stopped with an error before it finished." });
    return NextResponse.json({ ok: false, error: e?.message || "Unknown error" }, { status: 500 });
  }
}

export const POST = handle;
export const GET = handle;
