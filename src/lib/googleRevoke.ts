import { supabaseAdmin } from "./supabaseAdmin";

/**
 * YouTube API Services Developer Policies III.D.2.c.1: when a user revokes consent through the
 * API client, "the API Client must programmatically revoke that token right away".
 * https://developers.google.com/youtube/terms/developer-policies
 *
 * Google's endpoint takes an access or refresh token; revoking either ends the whole grant.
 * https://developers.google.com/identity/protocols/oauth2/web-server (Token revocation)
 */
const GOOGLE_REVOKE_URL = "https://oauth2.googleapis.com/revoke";

type AccountTokens = {
  id: string;
  provider: string;
  team_id?: string | null;
  user_id?: string | null;
  platform_user_id?: string | null;
  refresh_token?: string | null;
  access_token?: string | null;
};

/** Revokes one Google token. Never throws and never logs the token. */
export async function revokeGoogleToken(token: string | null | undefined): Promise<boolean> {
  if (!token) return false;
  try {
    const res = await fetch(GOOGLE_REVOKE_URL, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ token }).toString(),
      signal: AbortSignal.timeout(5000),
    });
    if (res.ok) return true;
    console.error(`[youtube-revoke] failed: HTTP ${res.status}`);
  } catch (e: any) {
    console.error(`[youtube-revoke] failed: ${e?.name || "network error"}`);
  }
  return false;
}

/**
 * Revokes the Google tokens of the YouTube accounts about to be deleted. A channel that is still
 * connected in another row (another team, say) is skipped: revoking ends the grant for every
 * token of that Google account, so it would disconnect that row too. For the same reason nothing is
 * revoked while the team, or the person who connected it, keeps another YouTube account: one Google
 * login can hold several channels, in several teams, and we can't tell whether this is that login.
 * Never throws.
 */
export async function revokeYouTubeAccounts(accounts: AccountTokens[]): Promise<void> {
  const youtube = accounts.filter((a) => a.provider === "youtube");
  if (youtube.length === 0) return;
  const deletingIds = accounts.map((a) => a.id);
  for (const acct of youtube) {
    try {
      if (acct.team_id) {
        const { data: kept, error } = await supabaseAdmin
          .from("platform_accounts")
          .select("id")
          .eq("provider", "youtube")
          .eq("team_id", acct.team_id)
          .not("id", "in", `(${deletingIds.join(",")})`)
          .limit(1);
        if (error || (kept && kept.length > 0)) {
          console.warn("[youtube-revoke] skipped: the team keeps another YouTube account");
          continue;
        }
      }
      if (acct.user_id) {
        const { data: kept, error } = await supabaseAdmin
          .from("platform_accounts")
          .select("id")
          .eq("provider", "youtube")
          .eq("user_id", acct.user_id)
          .not("id", "in", `(${deletingIds.join(",")})`)
          .limit(1);
        if (error || (kept && kept.length > 0)) {
          console.warn("[youtube-revoke] skipped: the same person keeps another YouTube account");
          continue;
        }
      }
      if (acct.platform_user_id) {
        const { data: others, error } = await supabaseAdmin
          .from("platform_accounts")
          .select("id")
          .eq("provider", "youtube")
          .eq("platform_user_id", acct.platform_user_id)
          .not("id", "in", `(${deletingIds.join(",")})`)
          .limit(1);
        if (error) {
          console.error("[youtube-revoke] skipped: could not check for other connections");
          continue;
        }
        if (others && others.length > 0) {
          console.warn("[youtube-revoke] skipped: channel still connected in another account row");
          continue;
        }
      }
      await revokeGoogleToken(acct.refresh_token || acct.access_token);
    } catch {
      console.error("[youtube-revoke] failed: unexpected error");
    }
  }
}
