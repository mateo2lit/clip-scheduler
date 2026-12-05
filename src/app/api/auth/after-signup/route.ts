import { NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabaseAdmin";

export const runtime = "nodejs";

export async function POST(req: Request) {
  try {
    const authHeader =
      req.headers.get("authorization") || req.headers.get("Authorization") || "";
    const token = authHeader.startsWith("Bearer ")
      ? authHeader.slice(7).trim()
      : "";

    if (!token) {
      return NextResponse.json(
        { ok: false, error: "Missing Authorization token" },
        { status: 401 }
      );
    }

    const { data: userData, error: userErr } =
      await supabaseAdmin.auth.getUser(token);

    if (userErr || !userData?.user?.id) {
      return NextResponse.json(
        { ok: false, error: "Invalid or expired session" },
        { status: 401 }
      );
    }

    const userId = userData.user.id;
    const userEmail = userData.user.email;

    // Idempotent: if user already has a team_members row, return early
    const { data: existing } = await supabaseAdmin
      .from("team_members")
      .select("id")
      .eq("user_id", userId)
      .limit(1)
      .maybeSingle();

    if (existing) {
      return NextResponse.json({ ok: true, is_new: false, message: "Already has team" });
    }

    // Check for pending invites matching this user's email
    if (userEmail) {
      const { data: invite } = await supabaseAdmin
        .from("team_invites")
        .select("id, team_id")
        .eq("email", userEmail.toLowerCase())
        .eq("status", "pending")
        .limit(1)
        .maybeSingle();

      if (invite) {
        // Add user to the inviting team as member
        await supabaseAdmin.from("team_members").insert({
          team_id: invite.team_id,
          user_id: userId,
          role: "member",
        });

        // Mark invite as accepted
        await supabaseAdmin
          .from("team_invites")
          .update({ status: "accepted" })
          .eq("id", invite.id);

        return NextResponse.json({ ok: true, is_new: false, message: "Joined team via invite" });
      }
    }

    // No invite found: create a new personal team
    const { data: team, error: teamErr } = await supabaseAdmin
      .from("teams")
      .insert({ name: "My Team", owner_id: userId })
      .select("id")
      .single();

    if (teamErr || !team) {
      return NextResponse.json(
        { ok: false, error: teamErr?.message || "Failed to create team" },
        { status: 500 }
      );
    }

    // Add user as owner
    await supabaseAdmin.from("team_members").insert({
      team_id: team.id,
      user_id: userId,
      role: "owner",
    });

    // Sign-up checkbox "Email me product updates and tips". Best effort: the columns may not
    // exist yet (migration 20261204 is run by hand), and this must never block sign-up.
    if (userData.user.user_metadata?.marketing_opt_in === true) {
      try {
        const { error: optInErr } = await supabaseAdmin
          .from("notification_preferences")
          .upsert(
            {
              user_id: userId,
              team_id: team.id,
              marketing_opt_in: true,
              marketing_opt_in_at: new Date().toISOString(),
              marketing_opt_in_source: "signup",
            },
            { onConflict: "user_id" }
          );
        if (optInErr) console.error("after-signup: marketing opt-in not saved:", optInErr.message);
      } catch (optInErr: any) {
        console.error("after-signup: marketing opt-in not saved:", optInErr?.message ?? optInErr);
      }
    }

    return NextResponse.json({ ok: true, is_new: true, message: "Team created" });
  } catch (e: any) {
    console.error("POST /api/auth/after-signup failed:", e?.message ?? e);
    return NextResponse.json(
      { ok: false, error: e?.message || "Server error" },
      { status: 500 }
    );
  }
}
