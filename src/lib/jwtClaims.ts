/**
 * Reads claims from a Supabase access token's payload, without verifying it
 * (auth.getUser does that). Tokens Supabase issues to OAuth clients carry a
 * `client_id` claim; website sessions don't, so website routes refuse any token
 * that has one.
 *
 * Import-free so it can be unit-tested standalone (scripts/test-team-auth.mjs).
 */

export const OAUTH_TOKEN_REFUSED_MESSAGE = "This sign-in can't be used here.";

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
