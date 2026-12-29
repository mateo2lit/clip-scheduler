import { hasWorkspaceSeat } from "@/lib/memberAccess";
import { NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import {
  getInstagramAuthConfig,
  exchangeCodeForToken,
  exchangeForLongLivedToken,
  getInstagramProfile,
} from "@/lib/instagram";
import { requireOwnerOrAdmin } from "@/lib/teamAuth";
import { endOAuthFlow, oauthStateErrorCode, readOAuthFlow } from "@/lib/oauthState";
import { cookies } from "next/headers";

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

    const { userId, teamId } = readOAuthFlow("instagram", state, req);

    // They must still be an owner or admin of the team they started from.
    const { data: membership } = await supabaseAdmin
      .from("team_members")
      .select("role, teams(plan, plan_status)")
      .eq("user_id", userId)
      .eq("team_id", teamId)
      .limit(1)
      .maybeSingle();

    if (!membership || requireOwnerOrAdmin(membership.role) || !hasWorkspaceSeat(membership.role, Array.isArray(membership.teams) ? membership.teams[0] : membership.teams)) return redirectError(req, "no_team");

    const { redirectUri } = getInstagramAuthConfig();

    const shortLived = await exchangeCodeForToken(code, redirectUri);
    const longLived = await exchangeForLongLivedToken(shortLived.access_token);
    const longLivedToken = longLived.access_token;
    const expiresAt = new Date(Date.now() + longLived.expires_in * 1000).toISOString();

    const profile = await getInstagramProfile(longLivedToken);
    const igUserId = profile.id;
    const profileName = profile.username || null;
    const avatarUrl = profile.profilePictureUrl || null;

    const { error: upsertErr } = await supabaseAdmin.from("platform_accounts").upsert(
      {
        user_id: userId,
        team_id: teamId,
        provider: "instagram",
        access_token: longLivedToken,
        refresh_token: longLivedToken,
        expiry: expiresAt,
        platform_user_id: igUserId,
        ig_user_id: igUserId,
        profile_name: profileName,
        avatar_url: avatarUrl,
        label: profileName,
        // The app-scoped ID from the token exchange, which Meta's data-deletion requests use
        meta_user_id: shortLived.user_id && shortLived.user_id !== "undefined" ? shortLived.user_id : null,
        updated_at: new Date().toISOString(),
        // Reconnected: clear "we told the owner to reconnect" (and with it needs_reconnect).
        last_reconnect_email_at: null,
      },
      { onConflict: "team_id,provider,platform_user_id" }
    );

    if (upsertErr) return redirectError(req, "save_failed");

    const siteUrl = getSiteUrl(req);
    const cookieStore = await cookies();
    const inOnboarding = cookieStore.get("clip-onboarding")?.value === "1";
    const redirectPath = inOnboarding ? "/onboarding" : "/settings";
    const response = NextResponse.redirect(`${siteUrl}${redirectPath}?connected=instagram`);
    if (inOnboarding) {
      response.cookies.set("clip-onboarding", "", { maxAge: 0, path: "/" });
    }
    return response;
  } catch (e: any) {
    const msg = e?.message || "";
    console.error("[instagram-callback]", msg);
    const stateError = oauthStateErrorCode(msg);
    if (stateError) return redirectError(req, stateError);
    if (msg.includes("token") || msg.includes("profile")) return redirectError(req, "token_exchange");
    return redirectError(req, "unknown");
  }
}
