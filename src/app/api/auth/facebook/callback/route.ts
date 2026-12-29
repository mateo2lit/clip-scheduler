import { hasWorkspaceSeat } from "@/lib/memberAccess";
import { NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import {
  getFacebookAuthConfig,
  exchangeForLongLivedToken,
  getFacebookUserId,
  getFacebookUserPages,
  findUnselectedFacebookPages,
  type SavedFacebookPage,
} from "@/lib/facebook";
import { requireOwnerOrAdmin } from "@/lib/teamAuth";
import { endOAuthFlow, oauthStateErrorCode, readOAuthFlow } from "@/lib/oauthState";
import { cookies } from "next/headers";
import { GRAPH_FACEBOOK } from "@/lib/platformVersions";

export const runtime = "nodejs";

function getSiteUrl(req: Request) {
  return (
    process.env.SITE_URL ||
    process.env.NEXTAUTH_URL ||
    process.env.NEXT_PUBLIC_SITE_URL ||
    new URL(req.url).origin
  );
}

function redirectError(req: Request, code: string): NextResponse {
  return NextResponse.redirect(`${getSiteUrl(req)}/settings?error=${code}`);
}

export async function GET(req: Request) {
  return endOAuthFlow(req, await handler(req));
}

async function handler(req: Request): Promise<NextResponse> {
  try {
    const url = new URL(req.url);

    const code = url.searchParams.get("code");
    const state = url.searchParams.get("state");
    const errorParam = url.searchParams.get("error");

    if (errorParam) return redirectError(req, "auth_denied");
    if (!code) return redirectError(req, "invalid");
    if (!state) return redirectError(req, "invalid");

    const { userId, teamId } = readOAuthFlow("facebook", state, req);

    // They must still be an owner or admin of the team they started from.
    const { data: membership } = await supabaseAdmin
      .from("team_members")
      .select("role, teams(plan, plan_status)")
      .eq("user_id", userId)
      .eq("team_id", teamId)
      .limit(1)
      .maybeSingle();

    if (!membership || requireOwnerOrAdmin(membership.role) || !hasWorkspaceSeat(membership.role, Array.isArray(membership.teams) ? membership.teams[0] : membership.teams)) return redirectError(req, "no_team");

    const { appId, appSecret, redirectUri } = getFacebookAuthConfig();

    // 1) Exchange code for short-lived token
    const tokenParams = new URLSearchParams({
      client_id: appId,
      client_secret: appSecret,
      redirect_uri: redirectUri,
      code,
    });

    const tokenRes = await fetch(
      `${GRAPH_FACEBOOK}/oauth/access_token?${tokenParams.toString()}`
    );

    if (!tokenRes.ok) return redirectError(req, "token_exchange");

    const tokenData = await tokenRes.json();
    if (tokenData.error) return redirectError(req, "token_exchange");

    const shortToken = tokenData.access_token;
    if (!shortToken) return redirectError(req, "token_exchange");

    // 2) Exchange for long-lived token (~60 days)
    const longLived = await exchangeForLongLivedToken(shortToken);
    const longLivedToken = longLived.access_token;
    const expiresIn = longLived.expires_in || 5184000;
    const expiresAt = new Date(Date.now() + expiresIn * 1000).toISOString();

    // 3) Fetch user's Pages
    const pages = await getFacebookUserPages(longLivedToken);

    if (pages.length === 0) return redirectError(req, "no_pages");

    // Lets Meta's data-deletion callback find this person's Pages later
    const metaUserId = await getFacebookUserId(longLivedToken);

    // Save every Page the user granted on Facebook's consent screen, not just the first,
    // so someone who manages several Pages can post to all of them. A Page without its
    // own access token can't be posted to, so it's skipped.
    const now = new Date().toISOString();
    const rows = pages
      .filter((page) => page.id && page.access_token)
      .map((page) => {
        const profileName: string | null = page.name || null;
        return {
          user_id: userId,
          team_id: teamId,
          provider: "facebook",
          access_token: longLivedToken,
          refresh_token: longLivedToken,
          expiry: expiresAt,
          platform_user_id: page.id,
          page_id: page.id,
          page_access_token: page.access_token,
          profile_name: profileName,
          avatar_url: `https://graph.facebook.com/${page.id}/picture?type=large`,
          label: profileName,
          meta_user_id: metaUserId,
          updated_at: now,
          // Reconnected: clear "we told the owner to reconnect" (and with it needs_reconnect).
          last_reconnect_email_at: null,
        };
      });

    if (rows.length === 0) return redirectError(req, "no_pages");

    // Pages connected earlier that were unticked this time keep their rows but can no
    // longer post, so name them now instead of letting a scheduled post fail later.
    const { data: saved } = await supabaseAdmin
      .from("platform_accounts")
      .select("id, page_id, platform_user_id, meta_user_id")
      .eq("team_id", teamId)
      .eq("provider", "facebook");
    const unselected = findUnselectedFacebookPages(
      (saved || []) as SavedFacebookPage[],
      rows.map((r) => r.page_id),
      metaUserId
    );

    const { error: upsertErr } = await supabaseAdmin.from("platform_accounts").upsert(
      rows,
      { onConflict: "team_id,provider,platform_user_id" }
    );

    if (upsertErr) return redirectError(req, "save_failed");

    const siteUrl = getSiteUrl(req);
    const cookieStore = await cookies();
    const inOnboarding = cookieStore.get("clip-onboarding")?.value === "1";
    const redirectPath = inOnboarding ? "/onboarding" : "/settings";
    // Row ids only (no Page names in the URL); Settings looks the names up itself.
    const unselectedParam = unselected.length
      ? `&fb_unselected=${unselected.map(encodeURIComponent).join(",")}`
      : "";
    const response = NextResponse.redirect(
      `${siteUrl}${redirectPath}?connected=facebook${unselectedParam}`
    );
    if (inOnboarding) {
      response.cookies.set("clip-onboarding", "", { maxAge: 0, path: "/" });
    }
    return response;
  } catch (e: any) {
    const msg = e?.message || "";
    const stateError = oauthStateErrorCode(msg);
    if (stateError) return redirectError(req, stateError);
    return redirectError(req, "unknown");
  }
}
