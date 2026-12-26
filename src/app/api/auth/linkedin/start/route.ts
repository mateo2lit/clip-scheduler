import { NextResponse } from "next/server";
import { getLinkedInAuthConfig } from "@/lib/linkedin";
import { getTeamContext, requireOwnerOrAdmin } from "@/lib/teamAuth";
import { beginOAuthFlow, rightAddressUrl } from "@/lib/oauthState";

export const runtime = "nodejs";

async function handler(req: Request) {
  const result = await getTeamContext(req);
  if (!result.ok) return result.error;

  const { userId, teamId, role } = result.ctx;
  const ownerCheck = requireOwnerOrAdmin(role);
  if (ownerCheck) return ownerCheck;

  const { clientId, redirectUri } = getLinkedInAuthConfig();

  const elsewhere = rightAddressUrl(req, redirectUri);
  if (elsewhere) return NextResponse.json({ ok: true, url: elsewhere });
  const flow = beginOAuthFlow({ platform: "linkedin", userId, teamId, req, callbackUrl: redirectUri });

  const params = new URLSearchParams({
    response_type: "code",
    client_id: clientId,
    redirect_uri: redirectUri,
    scope: "openid profile w_member_social",
    state: flow.state,
  });

  const authUrl = `https://www.linkedin.com/oauth/v2/authorization?${params.toString()}`;

  return flow.keep(NextResponse.json({ ok: true, url: authUrl, redirectUri }));
}

export async function POST(req: Request) {
  try {
    return await handler(req);
  } catch (e: any) {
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
    return NextResponse.json(
      { ok: false, error: e?.message || "Unknown error" },
      { status: 500 }
    );
  }
}
