import { NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { getTikTokAuthConfig } from "@/lib/tiktok";
import { getTeamContext, requireOwnerOrAdmin } from "@/lib/teamAuth";
import { beginOAuthFlow, rightAddressUrl } from "@/lib/oauthState";

export const runtime = "nodejs";

function readBearer(req: Request) {
  const h = req.headers.get("authorization") || req.headers.get("Authorization") || "";
  const m = h.match(/^Bearer\s+(.+)$/i);
  return m?.[1] || null;
}

async function handler(req: Request) {
  const result = await getTeamContext(req);
  if (!result.ok) return result.error;

  const { userId, teamId, role } = result.ctx;
  const ownerCheck = requireOwnerOrAdmin(role);
  if (ownerCheck) return ownerCheck;

  const { clientKey, redirectUri } = getTikTokAuthConfig();

  const elsewhere = rightAddressUrl(req, redirectUri);
  if (elsewhere) return NextResponse.json({ ok: true, url: elsewhere });
  const flow = beginOAuthFlow({ platform: "tiktok", userId, teamId, req, callbackUrl: redirectUri });

  const params = new URLSearchParams({
    client_key: clientKey,
    response_type: "code",
    scope: "user.info.basic,video.upload,video.publish,video.list",
    redirect_uri: redirectUri,
    state: flow.state,
    code_challenge: flow.codeChallenge,
    code_challenge_method: "S256",
  });

  const authUrl = `https://www.tiktok.com/v2/auth/authorize/?${params.toString()}`;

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
