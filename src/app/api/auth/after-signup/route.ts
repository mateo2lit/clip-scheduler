import { NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { getSessionUser } from "@/lib/teamAuth";
import { saveSignupSource } from "@/lib/saveSignupSource";
import { ensureOwnWorkspace, latestMembership } from "@/lib/workspaces";

export const runtime = "nodejs";

/**
 * POST /api/auth/after-signup
 * Called after a sign-in link or Google sign-in. Gives the user a workspace of their own if
 * they have none, and says how many team invites are waiting for their answer. It never joins
 * a team for them: that takes an explicit accept (POST /api/team/invites).
 * Optional body: { signup_source }, saved with a workspace that is new.
 */
export async function POST(req: Request) {
  try {
    const session = await getSessionUser(req);
    if (!session.ok) return session.error;
    const { user } = session;

    const { membership, error } = await latestMembership(user.id);
    if (error) throw new Error(error);

    // Idempotent: a user who already has a team keeps it
    let isNew = false;
    if (!membership) {
      const workspace = await ensureOwnWorkspace(user.id);
      if (!workspace) {
        return NextResponse.json(
          { ok: false, error: "Couldn't set up your workspace. Please try again." },
          { status: 500 }
        );
      }
      isNew = workspace.created;
      if (isNew) {
        const body = await req.json().catch(() => null);
        // New confirmation pages send the current choice. Without permission
        // skip both browser attribution and the email metadata fallback.
        if (body?.analytics_consent === undefined || body.analytics_consent === true) {
          await saveSignupSource(workspace.teamId, user, body?.signup_source);
        }
      }
    }

    // Invites are only shown to someone who has proved the address is theirs
    let pendingInvites = 0;
    if (user.email && user.email_confirmed_at) {
      const { count } = await supabaseAdmin
        .from("team_invites")
        .select("id", { count: "exact", head: true })
        .eq("email", user.email.toLowerCase())
        .eq("status", "pending");
      pendingInvites = count ?? 0;
    }

    return NextResponse.json({
      ok: true,
      is_new: isNew,
      pending_invites: pendingInvites,
      message: membership ? "Already has team" : "Team created",
    });
  } catch (e: any) {
    console.error("POST /api/auth/after-signup failed:", e?.message ?? e);
    return NextResponse.json(
      { ok: false, error: "Something went wrong. Please try again." },
      { status: 500 }
    );
  }
}
