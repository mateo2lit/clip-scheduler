import { NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { getTeamContext, requireOwnerOrAdmin } from "@/lib/teamAuth";
import { blueskyLogin } from "@/lib/blueskyUpload";
import { cleanBlueskyHandle } from "@/lib/blueskyHandle";

export const runtime = "nodejs";

export async function POST(req: Request) {
  try {
    const result = await getTeamContext(req);
    if (!result.ok) return result.error;
    const { userId, teamId, role } = result.ctx;
    const ownerCheck = requireOwnerOrAdmin(role);
    if (ownerCheck) return ownerCheck;

    const body = await req.json().catch(() => null);
    const handle = cleanBlueskyHandle(body?.handle);
    const appPassword = typeof body?.appPassword === "string" ? body.appPassword.trim() : "";

    if (!handle || !appPassword) {
      return NextResponse.json({ ok: false, error: "Enter your Bluesky handle and app password." }, { status: 400 });
    }

    // Authenticate with Bluesky
    let session: Awaited<ReturnType<typeof blueskyLogin>>;
    try {
      session = await blueskyLogin(handle, appPassword);
    } catch (e: any) {
      const message = String(e?.message ?? "");
      console.error("[bluesky/connect] login failed:", message.slice(0, 200));
      const refused = /failed: 40[01]\b/.test(message);
      return NextResponse.json(
        {
          ok: false,
          error: refused
            ? "Bluesky didn't accept that login. Check your handle (like name.bsky.social) and your app password."
            : "Bluesky isn't answering right now. Please try again in a minute.",
        },
        { status: refused ? 400 : 502 }
      );
    }

    // Fetch profile to get display name and avatar
    const displayName = session.handle || handle;
    let avatarUrl: string | null = null;
    try {
      const profileRes = await fetch(
        `https://public.api.bsky.app/xrpc/app.bsky.actor.getProfile?actor=${encodeURIComponent(session.did)}`
      );
      if (profileRes.ok) {
        const profile = await profileRes.json();
        avatarUrl = profile.avatar ?? null;
      }
    } catch {
      // Non-fatal — avatar stays null
    }

    // Upsert platform_accounts.
    // onConflict uses "team_id,provider,platform_user_id" after the multi-channel DB migration.
    const { error: upsertErr } = await supabaseAdmin.from("platform_accounts").upsert(
      {
        user_id: userId,
        team_id: teamId,
        provider: "bluesky",
        access_token: session.accessJwt,
        refresh_token: session.refreshJwt,
        platform_user_id: session.did,
        profile_name: displayName,
        avatar_url: avatarUrl,
        label: displayName,
        updated_at: new Date().toISOString(),
        // Reconnected: clear "we told the owner to reconnect" (and with it needs_reconnect).
        last_reconnect_email_at: null,
      },
      { onConflict: "team_id,provider,platform_user_id" }
    );

    if (upsertErr) {
      return NextResponse.json({ ok: false, error: upsertErr.message }, { status: 500 });
    }

    return NextResponse.json({ ok: true });
  } catch (e: any) {
    return NextResponse.json({ ok: false, error: e?.message || "Unknown error" }, { status: 500 });
  }
}
