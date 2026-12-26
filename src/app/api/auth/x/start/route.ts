import { NextResponse } from "next/server";
import { getXAuthConfig } from "@/lib/x";
import { getTeamContext, requireOwnerOrAdmin } from "@/lib/teamAuth";
import { beginOAuthFlow, rightAddressUrl } from "@/lib/oauthState";

export const runtime = "nodejs";

function getSiteUrl(req: Request) {
  return (
    process.env.SITE_URL ||
    process.env.NEXTAUTH_URL ||
    process.env.NEXT_PUBLIC_SITE_URL ||
    new URL(req.url).origin
  );
}

async function handler(req: Request) {
  const result = await getTeamContext(req);
  if (!result.ok) return result.error;

  const { userId, teamId, role } = result.ctx;
  const ownerCheck = requireOwnerOrAdmin(role);
  if (ownerCheck) return ownerCheck;

  const { clientId } = getXAuthConfig();
  const siteUrl = getSiteUrl(req);
  const redirectUri = `${siteUrl}/api/auth/x/callback`;

  const elsewhere = rightAddressUrl(req, redirectUri);
  if (elsewhere) return NextResponse.json({ ok: true, url: elsewhere });
  const flow = beginOAuthFlow({ platform: "x", userId, teamId, req, callbackUrl: redirectUri });

  const params = new URLSearchParams({
    client_id: clientId,
    response_type: "code",
    scope: "tweet.write tweet.read users.read offline.access media.write",
    redirect_uri: redirectUri,
    state: flow.state,
    code_challenge: flow.codeChallenge,
    code_challenge_method: "S256",
  });

  const authUrl = `https://twitter.com/i/oauth2/authorize?${params.toString()}`;

  return flow.keep(NextResponse.json({ ok: true, url: authUrl, redirectUri }));
}

export async function POST(req: Request) {
  try {
    return await handler(req);
  } catch (e: any) {
    console.error("[x/start] error:", e?.message, e?.stack);
    return NextResponse.json(
      { ok: false, error: e?.message || "Unknown error" },
      { status: 500 }
    );
  }
}

export async function GET(req: Request) {
  try {
    return await handler(req);
  } catch (e: any) {
    console.error("[x/start] error:", e?.message, e?.stack);
    return NextResponse.json(
      { ok: false, error: e?.message || "Unknown error" },
      { status: 500 }
    );
  }
}
