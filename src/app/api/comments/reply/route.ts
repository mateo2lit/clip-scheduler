import { NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { getTeamContext } from "@/lib/teamAuth";
import { getYouTubeOAuthClient, getYouTubeApi } from "@/lib/youtube";
import { GRAPH_FACEBOOK, GRAPH_INSTAGRAM } from "@/lib/platformVersions";
import { freshAccountToken } from "@/lib/freshAccountToken";
import { BlueskyReplyError, blueskySessionRefresher, replyOnBluesky } from "@/lib/blueskyReply";

export const runtime = "nodejs";

export async function POST(req: Request) {
  try {
    const result = await getTeamContext(req);
    if (!result.ok) return result.error;

    const { teamId } = result.ctx;

    const body = await req.json();
    const { platform, commentId, text, platformAccountId } = body as {
      platform: string;
      commentId: string;
      text: string;
      platformAccountId: string;
    };

    if (!platform || !commentId || !text?.trim()) {
      return NextResponse.json(
        { ok: false, error: "Missing platform, commentId, or text" },
        { status: 400 }
      );
    }

    if (!platformAccountId) {
      return NextResponse.json(
        { ok: false, error: "Missing platformAccountId" },
        { status: 400 }
      );
    }

    // Load platform account by ID — handles multi-account correctly
    const { data: account } = await supabaseAdmin
      .from("platform_accounts")
      .select("id, provider, refresh_token, access_token, page_access_token, platform_user_id, expiry")
      .eq("team_id", teamId)
      .eq("id", platformAccountId)
      .maybeSingle();

    if (!account || account.provider !== platform) {
      return NextResponse.json(
        { ok: false, error: `Account not found` },
        { status: 400 }
      );
    }

    if (platform === "youtube") {
      const auth = await getYouTubeOAuthClient({
        refreshToken: account.refresh_token,
      });
      const youtube = getYouTubeApi(auth);

      await youtube.comments.insert({
        part: ["snippet"],
        requestBody: {
          snippet: {
            parentId: commentId,
            textOriginal: text.trim(),
          },
        },
      });
    } else if (platform === "facebook") {
      const token = account.page_access_token;
      if (!token) {
        return NextResponse.json(
          { ok: false, error: "No Facebook page access token found" },
          { status: 400 }
        );
      }

      const url = `${GRAPH_FACEBOOK}/${commentId}/comments`;
      const res = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ message: text.trim(), access_token: token }),
      });

      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(
          err?.error?.message || `Facebook API error ${res.status}`
        );
      }
    } else if (platform === "instagram") {
      const token = account.access_token;
      if (!token) {
        return NextResponse.json(
          { ok: false, error: "No Instagram access token found" },
          { status: 400 }
        );
      }

      const url = `${GRAPH_INSTAGRAM}/${commentId}/replies`;
      const res = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ message: text.trim(), access_token: token }),
      });

      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(
          err?.error?.message || `Instagram API error ${res.status}`
        );
      }
    } else if (platform === "bluesky") {
      if (!account.platform_user_id || !account.refresh_token) {
        return NextResponse.json(
          { ok: false, error: "Reconnect Bluesky in Settings to reply to comments" },
          { status: 400 }
        );
      }

      let accessJwt: string;
      try {
        accessJwt = await freshAccountToken(supabaseAdmin, account, blueskySessionRefresher(account.platform_user_id));
      } catch (e: any) {
        console.error(`[comments] Bluesky login renewal failed for account ${account.id}:`, e?.message);
        return NextResponse.json(
          { ok: false, error: "ClipDash couldn't sign in to Bluesky. Try again, or reconnect Bluesky in Settings." },
          { status: 502 }
        );
      }

      try {
        await replyOnBluesky({ did: account.platform_user_id, accessJwt, commentUri: commentId, text: text.trim() });
      } catch (e: any) {
        if (e instanceof BlueskyReplyError) {
          return NextResponse.json({ ok: false, error: e.message }, { status: 400 });
        }
        console.error(`[comments] Bluesky reply failed for account ${account.id}:`, e?.message);
        return NextResponse.json(
          { ok: false, error: "Bluesky didn't accept the reply. Please try again." },
          { status: 502 }
        );
      }
    } else {
      return NextResponse.json(
        { ok: false, error: "Replies from ClipDash aren't available for this platform. Open the comment there to reply." },
        { status: 400 }
      );
    }

    return NextResponse.json({ ok: true });
  } catch (e: any) {
    return NextResponse.json(
      { ok: false, error: e?.message || "Unknown error" },
      { status: 500 }
    );
  }
}
