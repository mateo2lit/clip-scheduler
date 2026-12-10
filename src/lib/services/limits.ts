// Limits for the API. Callers never see plan names.
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { apiError } from "@/lib/apiV1/errors";
import { PLATFORM_LABELS, type Platform } from "@/lib/apiV1/schemas";
import { storageLimitBytes } from "@/lib/storageLimits";

export const MAX_UPLOAD_BYTES = 1_073_741_824;
export const UPLOAD_TICKET_TTL_SECONDS = 7200;
export const PENDING_APPROVAL_DAYS = 7;
/** Active (not revoked, not expired) API keys per team. */
export const API_KEY_LIMITS = { creator: 2, team: 10 } as const;

const DAY_MS = 86_400_000;

// ---- Storage ----

/** A pending ticket's file can start within its 2-hour upload window; 4 hours leaves room for a slow upload to land. */
const PENDING_RESERVATION_MS = 4 * 3_600_000;

/** Rows per read when summing a team's uploads (PostgREST returns at most 1000 per select). */
const USAGE_PAGE = 1000;

/** The sizes of the team's files still in storage, read in pages so a large team is not undercounted. */
async function liveUploadBytes(teamId: string): Promise<number> {
  let total = 0;
  for (let from = 0; ; from += USAGE_PAGE) {
    const { data, error } = await supabaseAdmin
      .from("uploads")
      .select("file_size")
      .eq("team_id", teamId)
      .eq("storage_deleted", false)
      .not("file_size", "is", null)
      .order("id", { ascending: true })
      .range(from, from + USAGE_PAGE - 1);
    if (error) throw new Error(`storage usage failed: ${error.message}`);
    const rows = (data ?? []) as Array<{ file_size: unknown }>;
    total += rows.reduce((n, r) => n + (Number(r.file_size) || 0), 0);
    if (rows.length < USAGE_PAGE) return total;
  }
}

/**
 * used = files still in storage; reserved = the declared sizes of tickets that can still get a
 * file (pending ones created in the last 4 hours) or already have one waiting to be checked
 * (uploaded); limit = the workspace's storage allowance.
 */
export async function storageUsage(teamId: string, plan: string | null): Promise<{ used_bytes: number; reserved_bytes: number; limit_bytes: number }> {
  const since = new Date(Date.now() - PENDING_RESERVATION_MS).toISOString();
  const tickets = () => supabaseAdmin.from("upload_tickets").select("declared_size").eq("team_id", teamId);
  const [used, pending, uploaded] = await Promise.all([
    liveUploadBytes(teamId),
    tickets().eq("status", "pending").gte("created_at", since),
    tickets().eq("status", "uploaded"),
  ]);
  const failed = pending.error ?? uploaded.error;
  if (failed) throw new Error(`storage usage failed: ${failed.message}`);
  const sum = (rows: Array<Record<string, unknown>> | null, col: string) => (rows ?? []).reduce((n, r) => n + (Number(r[col]) || 0), 0);
  return {
    used_bytes: used,
    reserved_bytes: sum(pending.data, "declared_size") + sum(uploaded.data, "declared_size"),
    limit_bytes: storageLimitBytes(plan),
  };
}

// ---- Per-account caps (rolling 24 h, both sides of the post's time) ----

export const DAILY_CAPS: Readonly<Record<Platform, number>> = Object.freeze({
  instagram: 50,
  facebook: 30,
  tiktok: 15,
  youtube: 10,
  x: 50,
  linkedin: 25,
  pinterest: 25,
  bluesky: 50,
});
export const CAP_COUNTED_STATUSES = ["pending_approval", "scheduled", "posting", "ig_processing", "posted"] as const;

/** Posts on the account in [at − 24 h, at] and in [at, at + 24 h], leaving out excludePostIds. */
export async function capCounts(accountId: string, at: Date, excludePostIds: string[] = []): Promise<{ before: number; after: number }> {
  const t = at.getTime();
  const lo = new Date(t - DAY_MS).toISOString(), mid = at.toISOString(), hi = new Date(t + DAY_MS).toISOString();
  const base = () => {
    let q = supabaseAdmin.from("scheduled_posts").select("id", { count: "exact", head: true })
      .eq("platform_account_id", accountId).in("status", [...CAP_COUNTED_STATUSES]);
    if (excludePostIds.length) q = q.not("id", "in", `(${excludePostIds.join(",")})`);
    return q;
  };
  const [b, a] = await Promise.all([base().gte("scheduled_for", lo).lte("scheduled_for", mid), base().gte("scheduled_for", mid).lte("scheduled_for", hi)]);
  if (b.error || a.error) throw new Error(`cap count failed: ${(b.error ?? a.error)!.message}`);
  return { before: b.count ?? 0, after: a.count ?? 0 };
}

/**
 * Throws cap_reached when either 24-hour window around `at` is already at the account's cap.
 * `alsoAt`: times of other posts on this account that are not stored at those times yet (posts
 * approved together with this one); each counts in the windows it falls in.
 */
export async function checkAccountCap(
  account: { id: string; provider: Platform },
  at: Date,
  excludePostIds: string[] = [],
  alsoAt: Date[] = [],
): Promise<void> {
  const cap = DAILY_CAPS[account.provider];
  const stored = await capCounts(account.id, at, excludePostIds);
  const t = at.getTime();
  const within = (lo: number, hi: number) => alsoAt.filter((d) => d.getTime() >= lo && d.getTime() <= hi).length;
  const before = stored.before + within(t - DAY_MS, t);
  const after = stored.after + within(t, t + DAY_MS);
  if (before >= cap || after >= cap) {
    throw apiError("cap_reached", {
      scope: "account",
      platform: PLATFORM_LABELS[account.provider],
      account_id: account.id,
      count: Math.max(before, after),
      at: at.toISOString(),
      cap,
    });
  }
}

/** The cap minus the busier of the two windows around `now`, never below 0. */
export async function postsRemainingToday(account: { id: string; provider: Platform }, now: Date): Promise<number> {
  const { before, after } = await capCounts(account.id, now);
  return Math.max(DAILY_CAPS[account.provider] - Math.max(before, after), 0);
}

// ---- Project-wide YouTube guard (API quota protection, all teams) ----

/** YouTube posts made through the API or MCP, across every team, per rolling 24 hours. */
export const PROJECT_YOUTUBE_API_DAILY_CAP = 80;

/**
 * Throws cap_reached (scope project_youtube) when adding `newRows` YouTube posts would take the
 * API/MCP-made ones created in the last 24 hours (cap statuses only) over the cap. Rows without a
 * source (website, legacy) never count. `excludePostIds`: stored rows that are among the new ones
 * (an approval counts its own rows once, as new).
 */
export async function checkProjectYouTubeGuard(newRows: number, now: Date, excludePostIds: string[] = []): Promise<void> {
  if (newRows <= 0) return;
  let q = supabaseAdmin
    .from("scheduled_posts")
    .select("id", { count: "exact", head: true })
    .eq("provider", "youtube")
    .in("source", ["api", "mcp"])
    .in("status", [...CAP_COUNTED_STATUSES])
    .gte("created_at", new Date(now.getTime() - DAY_MS).toISOString());
  if (excludePostIds.length) q = q.not("id", "in", `(${excludePostIds.join(",")})`);
  const { count, error } = await q;
  if (error) throw new Error(`project youtube count failed: ${error.message}`);
  const used = count ?? 0;
  if (used + newRows > PROJECT_YOUTUBE_API_DAILY_CAP) {
    // The count covers every team's posts, so it never goes back to the caller.
    throw apiError("cap_reached", { scope: "project_youtube", platform: PLATFORM_LABELS.youtube, limit: PROJECT_YOUTUBE_API_DAILY_CAP });
  }
}

// ---- Rate limits (fixed windows, per actor key; table api_rate_counters via api_rate_hit) ----

type Rl = { windowSeconds: number; max: number };
export const RATE_LIMITS = {
  all: { windowSeconds: 60, max: 120 },
  write: { windowSeconds: 60, max: 30 },
  upload_tickets: { windowSeconds: 3600, max: 30 },
  posts: { windowSeconds: 86400, max: 200 },
  drop_ticket: { windowSeconds: 3600, max: 30 },
  drop_ip: { windowSeconds: 3600, max: 120 },
  approval_email: { windowSeconds: 86400, max: 20 },
  // Keys created per user (user:<userId>), on the website.
  key_create: { windowSeconds: 3600, max: 10 },
  // Caps audit rows for refused keys (key:<keyId>); never surfaces as a 429 or a header.
  denied_audit: { windowSeconds: 3600, max: 10 },
} as const satisfies Record<string, Rl>;
export type RateBucket = keyof typeof RATE_LIMITS;

/** Buckets guarding anything that creates, changes or deletes: refused (503) when the limiter is down. */
export const WRITE_BUCKETS: readonly RateBucket[] = ["write", "upload_tickets", "posts", "drop_ticket", "drop_ip", "key_create"];

/** `unchecked`: the limiter was unavailable and a read bucket was let through; no rate headers come from it. */
export type RateResult = { allowed: boolean; limit: number; remaining: number; resetAt: string; retryAfter: number; unchecked?: boolean };

/**
 * Counts `cost` hits against `bucket` for `actorKey` ("key:<id>", "user:<id>", "ip:<addr>", …).
 * Refused hits use no quota. If the database call fails, write buckets throw 503
 * rate_limit_unavailable (fail closed) and read buckets are allowed (fail open).
 */
export async function rateLimit(actorKey: string, bucket: RateBucket, cost = 1): Promise<RateResult> {
  const { windowSeconds, max } = RATE_LIMITS[bucket];
  let row: { allowed: boolean; remaining: number; reset_at: string } | undefined;
  try {
    const { data, error } = await supabaseAdmin.rpc("api_rate_hit", {
      p_actor: actorKey,
      p_bucket: bucket,
      p_window_seconds: windowSeconds,
      p_max: max,
      p_cost: cost,
    });
    if (!error) row = Array.isArray(data) ? data[0] : data;
  } catch {
    row = undefined;
  }
  const resetMs = row ? Date.parse(row.reset_at) : NaN;
  if (!row || typeof row.allowed !== "boolean" || Number.isNaN(resetMs)) {
    console.error("[api] rate limit unavailable", bucket);
    if (WRITE_BUCKETS.includes(bucket)) throw apiError("rate_limit_unavailable");
    return { allowed: true, limit: max, remaining: max, resetAt: new Date(Date.now() + windowSeconds * 1000).toISOString(), retryAfter: 0, unchecked: true };
  }
  return {
    allowed: row.allowed,
    limit: max,
    remaining: Math.max(Number(row.remaining) || 0, 0),
    resetAt: new Date(resetMs).toISOString(),
    retryAfter: row.allowed ? 0 : Math.max(Math.ceil((resetMs - Date.now()) / 1000), 1),
  };
}

/**
 * What is left of `bucket` in the current window for `actorKey`, read from api_rate_counters
 * without counting a hit (the window start is computed as api_rate_hit does, from this server's
 * clock). Null when the counter can't be read. Informational only: never use it to allow a write.
 */
export async function rateRemaining(actorKey: string, bucket: RateBucket): Promise<{ remaining: number; resetAt: string } | null> {
  const { windowSeconds, max } = RATE_LIMITS[bucket];
  const startMs = Math.floor(Date.now() / 1000 / windowSeconds) * windowSeconds * 1000;
  try {
    const { data, error } = await supabaseAdmin
      .from("api_rate_counters")
      .select("count")
      .eq("actor", actorKey)
      .eq("bucket", bucket)
      .eq("window_start", new Date(startMs).toISOString())
      .maybeSingle<{ count: number }>();
    if (error) return null;
    return { remaining: Math.max(max - (Number(data?.count) || 0), 0), resetAt: new Date(startMs + windowSeconds * 1000).toISOString() };
  } catch {
    return null;
  }
}

/** Throws rate_limited for a refused result; its details carry what the 429 headers need. */
export function enforce(r: RateResult, bucket: RateBucket): void {
  if (r.allowed) return;
  throw apiError("rate_limited", {
    bucket,
    limit: r.limit,
    window_seconds: RATE_LIMITS[bucket].windowSeconds,
    retry_after: r.retryAfter,
    reset_at: r.resetAt,
  });
}
