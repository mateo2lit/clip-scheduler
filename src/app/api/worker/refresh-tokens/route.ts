import { NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { refreshFacebookToken } from "@/lib/facebook";
import { refreshInstagramToken } from "@/lib/instagram";
import { refreshXTokens } from "@/lib/x";
import { refreshLinkedInToken } from "@/lib/linkedin";
import {
  refreshBlueskySession,
  resolveBlueskyPdsServiceUrl,
} from "@/lib/blueskyUpload";
import { refreshPinterestToken } from "@/lib/pinterest";
import { sendReconnectEmail } from "@/lib/email";
import { getWorkerSecret, getCronSecret } from "@/lib/workerSecret";
import { runApiCleanup } from "@/lib/services/apiCleanup";

const RECONNECT_EMAIL_THROTTLE_MS = 24 * 60 * 60 * 1000; // 24 hours

function isHardReconnectError(message: string): boolean {
  const m = (message || "").toLowerCase();
  return (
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

async function maybeSendReconnectEmail(acct: {
  id: string;
  provider: string;
  team_id: string;
  last_reconnect_email_at?: string | null;
}) {
  // Throttle: skip if we emailed for this account within the last 24h.
  if (acct.last_reconnect_email_at) {
    const since = Date.now() - new Date(acct.last_reconnect_email_at).getTime();
    if (since < RECONNECT_EMAIL_THROTTLE_MS) return;
  }

  const { data: team } = await supabaseAdmin
    .from("teams")
    .select("owner_id")
    .eq("id", acct.team_id)
    .maybeSingle();

  const ownerId = team?.owner_id;
  if (!ownerId) return;

  const { data: userRes } = await supabaseAdmin.auth.admin.getUserById(ownerId);
  const email = userRes?.user?.email;
  if (!email) return;

  const { data: prefs } = await supabaseAdmin
    .from("notification_preferences")
    .select("notify_reconnect")
    .eq("user_id", ownerId)
    .maybeSingle();

  if (prefs?.notify_reconnect === false) return; // explicitly opted out

  await sendReconnectEmail(email, acct.provider);

  await supabaseAdmin
    .from("platform_accounts")
    .update({ last_reconnect_email_at: new Date().toISOString() })
    .eq("id", acct.id);
}

export const runtime = "nodejs";
export const maxDuration = 300;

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

type StorageCleanupReport = { uploads_checked: number; files_deleted: number; stopped_early: boolean; errors: number };

/**
 * The storage cleanups: the 7-day safety net for uploads whose posts are all finished, and
 * orphaned AI Clips audio chunks. `startedAt` is when the run began. Never throws.
 */
async function runStorageCleanup(startedAt: number): Promise<StorageCleanupReport> {
  const report: StorageCleanupReport = { uploads_checked: 0, files_deleted: 0, stopped_early: false, errors: 0 };
  const timeUp = () => {
    if (Date.now() - startedAt < STORAGE_CLEANUP_DEADLINE_MS) return false;
    report.stopped_early = true;
    return true;
  };

  // ── 7-day storage cleanup safety net ────────────────────────────────────────
  // Deletes files for uploads where every scheduled_post is in a terminal state
  // and a post's scheduled_for is older than 7 days.
  // This catches files that were never cleaned up (e.g., a post that permanently failed).
  // Walks only uploads whose file is still there (storage_deleted = false), in id order, a page at
  // a time, so files already cleaned can't crowd out newer ones. An upload with no posts at all is
  // left to the API cleanup's own rule.
  try {
    const DEFAULT_BUCKET = process.env.UPLOADS_BUCKET || "uploads";
    const sevenDaysAgoMs = Date.now() - 7 * 24 * 60 * 60 * 1000;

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

    let lastId: string | null = null;
    pages: for (;;) {
      if (timeUp()) break;
      // Keyset paging (id > last id seen): a page's own deletions can't shift the next page.
      let pageQuery = supabaseAdmin
        .from("uploads")
        .select("id, bucket, file_path, storage_path, path, object_path")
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
          if (!allPosts || allPosts.length === 0) continue;
          // Only delete if ALL posts for this upload are in terminal states
          if (!allPosts.every((p: any) => ["posted", "failed"].includes(p.status))) continue;
          // ...and one of them was scheduled more than 7 days ago.
          if (!allPosts.some((p: any) => p.scheduled_for && Date.parse(p.scheduled_for) < sevenDaysAgoMs)) continue;

          const pathCol = ["file_path", "storage_path", "path", "object_path"].find(
            (k) => typeof upload[k] === "string" && upload[k].trim()
          );
          if (!pathCol) continue;

          const storagePath = upload[pathCol];
          const bucket = upload.bucket?.trim() || DEFAULT_BUCKET;

          try {
            await supabaseAdmin.storage.from(bucket).remove([storagePath]);
            await supabaseAdmin.from("uploads").update({ storage_deleted: true }).eq("id", upload.id);
            report.files_deleted += 1;
          } catch {
            report.errors += 1; // Non-fatal
          }
        }
      }
      if (page.length < CLEANUP_UPLOAD_PAGE) break;
    }
  } catch {
    // Non-fatal — don't let cleanup failure affect the token refresh response
    report.errors += 1;
  }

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
      await supabaseAdmin.storage.from("clips").remove(paths);
      await supabaseAdmin
        .from("ai_clip_audio_chunks")
        .delete()
        .in("id", orphans.map((r) => r.id));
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
async function runRefresh(req: Request) {
  requireWorkerAuth(req);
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

  const results: any[] = [];

  const sevenDaysFromNow = Date.now() + 7 * 24 * 60 * 60 * 1000;

  const { data: accounts, error } = await supabaseAdmin
    .from("platform_accounts")
    .select(
      "id, provider, access_token, refresh_token, expiry, team_id, platform_user_id, page_id, last_reconnect_email_at"
    )
    .in("provider", ["facebook", "instagram", "x", "linkedin", "bluesky", "pinterest"])
    .order("expiry", { ascending: true, nullsFirst: true });

  // The storage cleanup does not depend on the accounts, so these early answers still run it.
  if (error) {
    const storageCleanup = await runStorageCleanup(startedAt);
    return NextResponse.json({ ok: false, error: error.message, api_cleanup: apiCleanup, storage_cleanup: storageCleanup }, { status: 500 });
  }

  if (!accounts || accounts.length === 0) {
    const storageCleanup = await runStorageCleanup(startedAt);
    return NextResponse.json({ ok: true, message: "No accounts to refresh", refreshed: 0, results: [], api_cleanup: apiCleanup, storage_cleanup: storageCleanup });
  }

  // Filter: Bluesky always refreshes; everyone else only when expiring soon or missing expiry.
  const due = accounts.filter((a) => {
    if (a.provider === "bluesky") return true;
    if (!a.expiry) return true;
    return new Date(a.expiry).getTime() < sevenDaysFromNow;
  });

  for (const acct of due) {
    try {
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

        await supabaseAdmin
          .from("platform_accounts")
          .update(updateData)
          .eq("id", acct.id);
      } else if (acct.provider === "instagram") {
        const token = acct.access_token;
        if (!token) throw new Error("No token to refresh");

        const refreshed = await refreshInstagramToken(token);
        newToken = refreshed.access_token;
        newExpiry = new Date(Date.now() + (refreshed.expires_in || 5184000) * 1000).toISOString();

        await supabaseAdmin
          .from("platform_accounts")
          .update({
            access_token: newToken,
            refresh_token: newToken,
            expiry: newExpiry,
            updated_at: new Date().toISOString(),
          })
          .eq("id", acct.id);
      } else if (acct.provider === "x") {
        const token = acct.refresh_token;
        if (!token) throw new Error("No refresh_token to refresh");

        const refreshed = await refreshXTokens(token);
        const newXToken = refreshed.access_token;
        const newXExpiry = new Date(Date.now() + refreshed.expires_in * 1000).toISOString();

        await supabaseAdmin
          .from("platform_accounts")
          .update({
            access_token: newXToken,
            refresh_token: refreshed.refresh_token,
            expiry: newXExpiry,
            updated_at: new Date().toISOString(),
          })
          .eq("id", acct.id);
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

        await supabaseAdmin
          .from("platform_accounts")
          .update({
            access_token: newToken,
            // LinkedIn rotates refresh tokens; keep old one if a new one wasn't issued.
            refresh_token: refreshed.refresh_token || refreshTokenStored,
            expiry: newExpiry,
            updated_at: new Date().toISOString(),
          })
          .eq("id", acct.id);
      } else if (acct.provider === "bluesky") {
        const refreshJwt = acct.refresh_token;
        if (!refreshJwt) throw new Error("No Bluesky refreshJwt on file");

        const did = (acct as any).platform_user_id || "";
        const serviceUrl = did
          ? await resolveBlueskyPdsServiceUrl(did)
          : "https://bsky.social";

        const refreshed = await refreshBlueskySession(serviceUrl, refreshJwt);

        await supabaseAdmin
          .from("platform_accounts")
          .update({
            access_token: refreshed.accessJwt,
            refresh_token: refreshed.refreshJwt,
            // Bluesky doesn't expose a stable expiry; clear it so the next run picks this up again.
            updated_at: new Date().toISOString(),
          })
          .eq("id", acct.id);
      } else if (acct.provider === "pinterest") {
          const token = acct.refresh_token ?? acct.access_token;
          if (!token) throw new Error("No token to refresh");

          const refreshed = await refreshPinterestToken(token);
          newToken = refreshed.access_token;
          newExpiry = new Date(Date.now() + (refreshed.expires_in || 2592000) * 1000).toISOString();

          await supabaseAdmin
            .from("platform_accounts")
            .update({
              access_token: newToken,
              refresh_token: refreshed.refresh_token,
              expiry: newExpiry,
              updated_at: new Date().toISOString(),
            })
            .eq("id", acct.id);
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

      results.push({ id: acct.id, provider: acct.provider, ok: true });
    } catch (e: any) {
      const message = e?.message || "Unknown error";
      results.push({ id: acct.id, provider: acct.provider, ok: false, error: message });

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

  return NextResponse.json({
    ok: true,
    refreshed: results.filter((r) => r.ok).length,
    failed: results.filter((r) => !r.ok).length,
    results,
    api_cleanup: apiCleanup,
    storage_cleanup: storageCleanup,
  });
}

export async function POST(req: Request) {
  try {
    return await runRefresh(req);
  } catch (e: any) {
    return NextResponse.json({ ok: false, error: e?.message || "Unknown error" }, { status: 500 });
  }
}

export async function GET(req: Request) {
  try {
    return await runRefresh(req);
  } catch (e: any) {
    return NextResponse.json({ ok: false, error: e?.message || "Unknown error" }, { status: 500 });
  }
}
