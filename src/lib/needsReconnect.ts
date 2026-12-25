// Import-free so tests can load it directly.

type TokenState = { provider: string; expiry?: string | null; last_reconnect_email_at?: string | null };

/** Long-lived tokens: once these pass their expiry only the owner can renew them. */
const EXPIRING_TOKEN_PROVIDERS = ["facebook", "instagram", "linkedin", "pinterest"];
/** The nightly refresh only renews tokens this close to expiry, so only then can its flag be current. */
const REFRESH_WINDOW_MS = 7 * 86_400_000;

/**
 * True when a long-lived token has expired, or when we told the owner to reconnect
 * (last_reconnect_email_at, cleared by a successful refresh and by every reconnect) and the token
 * has not been replaced since. X, TikTok and YouTube access tokens are short-lived and renewed
 * automatically, so their expiry alone means nothing.
 */
export function needsReconnect(row: TokenState, nowMs: number): boolean {
  const expiresMs = row.expiry ? Date.parse(row.expiry) : NaN;
  const hasExpiry = !Number.isNaN(expiresMs);
  if (EXPIRING_TOKEN_PROVIDERS.includes(row.provider) && hasExpiry && expiresMs <= nowMs) return true;
  return !!row.last_reconnect_email_at && (!hasExpiry || expiresMs - nowMs < REFRESH_WINDOW_MS);
}
