// Limits for the API. Callers never see plan names.
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { apiError } from "@/lib/apiV1/errors";

export const MAX_UPLOAD_BYTES = 1_073_741_824;
export const UPLOAD_TICKET_TTL_SECONDS = 7200;
export const PENDING_APPROVAL_DAYS = 7;
/** Active (not revoked, not expired) API keys per team. */
export const API_KEY_LIMITS = { creator: 2, team: 10 } as const;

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
} as const satisfies Record<string, Rl>;
export type RateBucket = keyof typeof RATE_LIMITS;

/** Buckets guarding anything that creates, changes or deletes: refused (503) when the limiter is down. */
export const WRITE_BUCKETS: readonly RateBucket[] = ["write", "upload_tickets", "posts", "drop_ticket", "drop_ip"];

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
