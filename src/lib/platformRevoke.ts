import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { revokeYouTubeAccounts } from "@/lib/googleRevoke";
import { getTikTokAccessToken, getTikTokAuthConfig } from "@/lib/tiktok";
import { getXAuthConfig } from "@/lib/x";
import { withDeadline } from "@/lib/withDeadline";

/**
 * Ends ClipDash's access at the platform for accounts about to be removed: YouTube, TikTok and X.
 * The other platforms have no documented call that ends one connection only, so they are left alone.
 */
export type RevocableAccount = {
  id: string;
  provider: string;
  team_id?: string | null;
  user_id?: string | null;
  platform_user_id?: string | null;
  refresh_token?: string | null;
  access_token?: string | null;
  expiry?: string | null;
};

/** The longest one account may hold up the disconnect. */
const REVOKE_TIMEOUT_MS = 8000;

async function postRevoke(url: string, body: Record<string, string>, headers: Record<string, string> = {}): Promise<void> {
  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded", ...headers },
    body: new URLSearchParams(body).toString(),
    signal: AbortSignal.timeout(5000),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  // TikTok can describe an error in an answer with status 200; success has an empty body.
  const answer = await res.json().catch(() => null);
  if (answer?.error) throw new Error("refused");
}

const revokers: Record<string, (acct: RevocableAccount) => Promise<void>> = {
  // https://developers.tiktok.com/docs/en/oauth-revoke-a-user-access-token
  // It takes an access token, and those last about 2 hours, so an old one is renewed first.
  async tiktok(acct) {
    let token = acct.access_token;
    if (acct.refresh_token) {
      token = (await getTikTokAccessToken({
        refreshToken: acct.refresh_token, accessToken: acct.access_token, expiresAt: acct.expiry,
      })).accessToken;
    }
    if (!token) return;
    const { clientKey, clientSecret } = getTikTokAuthConfig();
    await postRevoke("https://open.tiktokapis.com/v2/oauth/revoke/", { client_key: clientKey, client_secret: clientSecret, token });
  },

  // https://docs.x.com/fundamentals/authentication/oauth-2-0/user-access-token (revoke)
  // It ends the token it is given, so both are sent.
  async x(acct) {
    const { clientId, clientSecret } = getXAuthConfig();
    const headers = { Authorization: `Basic ${Buffer.from(`${clientId}:${clientSecret}`).toString("base64")}` };
    const tokens = [acct.refresh_token, acct.access_token].filter((t): t is string => !!t);
    const results = await Promise.allSettled(tokens.map((token) => postRevoke("https://api.x.com/2/oauth2/revoke", { token }, headers)));
    const failed = results.find((r): r is PromiseRejectedResult => r.status === "rejected");
    if (failed) throw failed.reason;
  },
};

/**
 * True only when it is certain that no other row uses the same login. Another team can have the same
 * account connected, and ending the access could disconnect it there too. A row of the same person
 * that doesn't say which login it is may be that login.
 */
async function isOnlyConnection(acct: RevocableAccount, removingIds: string[]): Promise<boolean> {
  if (!acct.platform_user_id || !acct.user_id) return false;
  const remaining = () => supabaseAdmin
    .from("platform_accounts")
    .select("id")
    .eq("provider", acct.provider)
    .not("id", "in", `(${removingIds.join(",")})`)
    .limit(1);
  const lookups = await Promise.all([
    remaining().eq("platform_user_id", acct.platform_user_id),
    remaining().is("platform_user_id", null).eq("user_id", acct.user_id),
  ]);
  return lookups.every(({ data, error }) => !error && (data ?? []).length === 0);
}

/** Call before the rows are deleted. Best effort: never throws, and never logs a token or an account id. */
export async function revokeAccounts(accounts: RevocableAccount[]): Promise<void> {
  const removingIds = accounts.map((a) => a.id);
  const others = accounts.filter((a) => Object.hasOwn(revokers, a.provider));
  await Promise.all([
    revokeYouTubeAccounts(accounts),
    ...others.map(async (acct) => {
      try {
        if (!(await isOnlyConnection(acct, removingIds))) {
          console.warn(`[revoke] ${acct.provider} skipped: the login may still be used by another connection`);
          return;
        }
        await withDeadline(revokers[acct.provider](acct), REVOKE_TIMEOUT_MS, "no answer in time");
      } catch (e: any) {
        // Only the kind of failure: a platform's own message can carry more.
        const reason = /^(HTTP \d+|refused|no answer in time)$/.test(e?.message) ? e.message : e?.name || "error";
        console.error(`[revoke] ${acct.provider} failed: ${reason}`);
      }
    }),
  ]);
}
