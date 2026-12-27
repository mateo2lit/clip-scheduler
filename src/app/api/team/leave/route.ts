import { NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { getTeamContext } from "@/lib/teamAuth";
import { ensureOwnWorkspace, latestMembership } from "@/lib/workspaces";
import { revokeForFormerMember } from "@/lib/oauth/connections";

export const runtime = "nodejs";

/**
 * POST /api/team/leave
 * A member leaves the team they are working in and goes back to their own workspace.
 * Posts and accounts they added stay with the team.
 */
export async function POST(req: Request) {
  try {
    const result = await getTeamContext(req, { leaving: true });
    if (!result.ok) return result.error;
    const { userId, teamId, role } = result.ctx;

    if (role === "owner") {
      return NextResponse.json({ ok: false, error: "The team owner can't leave their own team" }, { status: 400 });
    }

    const { error } = await supabaseAdmin
      .from("team_members")
      .delete()
      .eq("team_id", teamId)
      .eq("user_id", userId)
      .neq("role", "owner");
    if (error) throw new Error(error.message);
    await revokeForFormerMember(teamId, userId); // the AI apps they connected to this workspace

    // If this fails, the workspace is set up on their next request (getTeamContext)
    const { membership, error: otherErr } = await latestMembership(userId);
    if (!membership && !otherErr) await ensureOwnWorkspace(userId);

    return NextResponse.json({ ok: true, message: "You left the team" });
  } catch (e: any) {
    console.error("POST /api/team/leave failed:", e?.message ?? e);
    return NextResponse.json({ ok: false, error: "Something went wrong. Please try again." }, { status: 500 });
  }
}
