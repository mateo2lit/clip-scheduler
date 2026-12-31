import { hasWorkspaceSeat } from "@/lib/memberAccess";
import { NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { getTikTokAuthConfig } from "@/lib/tiktok";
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

    const { userId, teamId, codeVerifier } = readOAuthFlow("tiktok", state, req);

    // They must still be an owner or admin of the team they started from.
    const { data: membership } = await supabaseAdmin
      .from("team_members")
      .select("role, teams(plan, plan_status)")
      .eq("user_id", userId)
      .eq("team_id", teamId)
      .limit(1)
      .maybeSingle();

    if (!membership || requireOwnerOrAdmin(membership.role) || !hasWorkspaceSeat(membership.role, Array.isArray(membership.teams) ? membership.teams[0] : membership.teams)) return redirectError(req, "no_team");

    const { clientKey, clientSecret, redirectUri } = getTikTokAuthConfig();

    const tokenRes = await fetch("https://open.tiktokapis.com/v2/oauth/token/", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        client_key: clientKey,
        client_secret: clientSecret,
        code,
        grant_type: "authorization_code",
        redirect_uri: redirectUri,
        code_verifier: codeVerifier,
      }),
    });

    if (!tokenRes.ok) return redirectError(req, "token_exchange");

    const tokens = await tokenRes.json();
    if (tokens.error) return redirectError(req, "token_exchange");

    const accessToken = tokens.access_token;
    const refreshToken = tokens.refresh_token;
    const openId = tokens.open_id;
    const expiresIn = tokens.expires_in;

    if (!accessToken || !refreshToken) return redirectError(req, "token_exchange");

    const expiresAt = new Date(Date.now() + expiresIn * 1000).toISOString();

    const existingQ = supabaseAdmin
      .from("platform_accounts")
      .select("id, refresh_token")
      .eq("team_id", teamId)
      .eq("provider", "tiktok");
    const existing = openId
      ? await existingQ.eq("platform_user_id", openId).maybeSingle()
      : await existingQ.maybeSingle();

    // Reconnecting must work when the old login can't be read, as long as there is a new one.
    if (existing.error && !refreshToken) return redirectError(req, "save_failed");

    const refreshTokenToStore = refreshToken || existing.data?.refresh_token;
    if (!refreshTokenToStore) return redirectError(req, "token_exchange");

    let profileName: string | null = null;
    let avatarUrl: string | null = null;
    try {
      const profileRes = await fetch(
        "https://open.tiktokapis.com/v2/user/info/?fields=display_name,avatar_url",
        { headers: { Authorization: `Bearer ${accessToken}` } }
      );
      if (profileRes.ok) {
        const profileData = await profileRes.json();
        const user = profileData?.data?.user;
        if (user) {
          profileName = user.display_name ?? null;
          avatarUrl = user.avatar_url ?? null;
        }
      }
    } catch (profileErr) {
      console.warn("Failed to fetch TikTok user info:", profileErr);
    }

    const conflictTarget = openId ? "team_id,provider,platform_user_id" : "team_id,provider";
    const { error: upsertErr } = await supabaseAdmin.from("platform_accounts").upsert(
      {
        user_id: userId,
        team_id: teamId,
        provider: "tiktok",
        access_token: accessToken,
        refresh_token: refreshTokenToStore,
        platform_user_id: openId || null,
        expiry: expiresAt,
        profile_name: profileName,
        avatar_url: avatarUrl,
        label: profileName,
        updated_at: new Date().toISOString(),
        // Reconnected: clear "we told the owner to reconnect" (and with it needs_reconnect).
        last_reconnect_email_at: null,
      },
      { onConflict: conflictTarget }
    );

    if (upsertErr) return redirectError(req, "save_failed");

    const siteUrl = getSiteUrl(req);
    const cookieStore = await cookies();
    const inOnboarding = cookieStore.get("clip-onboarding")?.value === "1";
    const redirectPath = inOnboarding ? "/onboarding" : "/settings";
    const response = NextResponse.redirect(`${siteUrl}${redirectPath}?connected=tiktok`);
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
