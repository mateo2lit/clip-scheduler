// Limits for the sign-in addresses, on the same counters as the API's (api_rate_hit). Kept apart from
// services/limits.ts because these are counted per network address, per app host or per connection.
import { supabaseAdmin } from "@/lib/supabaseAdmin";

type Limit = { windowSeconds: number; max: number; ifUnavailable: "allow" | "refuse" };

export const SIGN_IN_LIMITS = {
  oauth_authorize: { windowSeconds: 3600, max: 60, ifUnavailable: "refuse" }, // per address
  // New registrations only: an app that is already registered with the same addresses gets the same answer again.
  oauth_register: { windowSeconds: 3600, max: 30, ifUnavailable: "refuse" }, // per address
  oauth_register_all: { windowSeconds: 86_400, max: 1000, ifUnavailable: "refuse" }, // everyone together
  // ChatGPT's addresses for one connection each can be made up without end, so they have a day's number of
  // their own: using it up cannot stop another app's first registration.
  oauth_register_per_connection: { windowSeconds: 86_400, max: 1000, ifUnavailable: "refuse" },
  oauth_fetch: { windowSeconds: 3600, max: 60, ifUnavailable: "refuse" }, // per app host
  oauth_consent: { windowSeconds: 3600, max: 30, ifUnavailable: "refuse" }, // per person
  // Failed tries only. Never limit every token request by address: all of claude.ai shares a few.
  oauth_token_bad: { windowSeconds: 3600, max: 300, ifUnavailable: "allow" }, // per address
  oauth_refresh: { windowSeconds: 3600, max: 60, ifUnavailable: "allow" }, // per connection
} as const satisfies Record<string, Limit>;

export type SignInBucket = keyof typeof SIGN_IN_LIMITS;
export type LimitResult = { allowed: boolean; retryAfter: number };

/** Counts one hit for `who` ("ip:…", "host:…", "user:…", "oauth:…", "all"). */
export async function signInLimit(who: string, bucket: SignInBucket): Promise<LimitResult> {
  const { windowSeconds, max, ifUnavailable } = SIGN_IN_LIMITS[bucket];
  try {
    const { data, error } = await supabaseAdmin.rpc("api_rate_hit", { p_actor: who, p_bucket: bucket, p_window_seconds: windowSeconds, p_max: max, p_cost: 1 });
    const row = (Array.isArray(data) ? data[0] : data) as { allowed?: unknown; reset_at?: string } | null;
    if (!error && row && typeof row.allowed === "boolean") {
      const seconds = Math.ceil((Date.parse(row.reset_at ?? "") - Date.now()) / 1000);
      return { allowed: row.allowed, retryAfter: row.allowed ? 0 : Math.max(Number.isFinite(seconds) ? seconds : windowSeconds, 1) };
    }
  } catch {
    // Handled as unavailable below.
  }
  console.error("[oauth] limit unavailable", bucket);
  return { allowed: ifUnavailable === "allow", retryAfter: ifUnavailable === "allow" ? 0 : 60 };
}
