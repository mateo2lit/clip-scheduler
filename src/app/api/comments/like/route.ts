import { NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { getTeamContext } from "@/lib/teamAuth";
import { GRAPH_FACEBOOK } from "@/lib/platformVersions";

export const runtime = "nodejs";

export async function POST(req: Request) {
  try {
    const result = await getTeamContext(req);
    if (!result.ok) return result.error;

    const { teamId } = result.ctx;

    const body = await req.json();
    const { platform, commentId, platformAccountId } = body as {
      platform: string;
      commentId: string;
      platformAccountId: string;
    };

    if (!platform || !commentId || !platformAccountId) {
      return NextResponse.json(
        { ok: false, error: "Missing platform, commentId, or platformAccountId" },
        { status: 400 }
      );
    }

    const { data: account } = await supabaseAdmin
      .from("platform_accounts")
      .select("provider, page_access_token")
      .eq("team_id", teamId)
      .eq("id", platformAccountId)
      .maybeSingle();

    if (!account || account.provider !== platform) {
      return NextResponse.json(
        { ok: false, error: "Account not found" },
        { status: 400 }
      );
    }

    if (platform === "facebook") {
      const token = account.page_access_token;
      if (!token) {
        return NextResponse.json(
          { ok: false, error: "No Facebook page access token found" },
          { status: 400 }
        );
      }

      const url = `${GRAPH_FACEBOOK}/${commentId}/likes`;
      const res = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ access_token: token }),
      });

      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err?.error?.message || `Facebook API error ${res.status}`);
      }

      return NextResponse.json({ ok: true });
    } else {
      // YouTube, Instagram and Bluesky likes aren't available here, so never report one as done.
      return NextResponse.json(
        { ok: false, error: "Likes from ClipDash only work on Facebook comments." },
        { status: 400 }
      );
    }
  } catch (e: any) {
    return NextResponse.json(
      { ok: false, error: e?.message || "Unknown error" },
      { status: 500 }
    );
  }
}
