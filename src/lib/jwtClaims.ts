/**
 * Reads claims from a Supabase access token's payload, without verifying it
 * (auth.getUser does that). Tokens Supabase issues to OAuth clients carry a
 * `client_id` claim; website sessions don't, so website routes refuse any token
 * that has one.
 *
 * Import-free so it can be unit-tested standalone (scripts/test-team-auth.mjs).
 */

export const OAUTH_TOKEN_REFUSED_MESSAGE = "This sign-in can't be used here.";

/** Website routes refuse Clip Dash API keys before any token is sent to Supabase Auth. */
export const API_KEY_REFUSED_MESSAGE = "API keys work only on /api/v1. Sign in to use the website.";

/** True for a Clip Dash API key (cd_live_…); these work only on /api/v1 (and /api/mcp). */
export function isApiKeyToken(token: string): boolean {
  return token.startsWith("cd_live_");
}

/** True for a code or token of an AI app that signed in (cd_oat_…, cd_ort_…, cd_oac_…); they work only on /api/mcp. */
export function isConnectionToken(token: string): boolean {
  return /^cd_o(?:at|rt|ac)_/.test(token);
}

/** True when the payload has a `client_id` key (any value, even null) or can't be read. */
export function hasClientIdClaim(token: string): boolean {
  try {
    const part = token.split(".")[1];
    if (!part) return true;
    const base64 = part.replace(/-/g, "+").replace(/_/g, "/");
    const payload = JSON.parse(atob(base64.padEnd(Math.ceil(base64.length / 4) * 4, "=")));
    return "client_id" in payload;
  } catch {
    return true;
  }
}
