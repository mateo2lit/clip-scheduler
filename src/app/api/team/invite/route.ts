import { NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { getTeamContext, requireOwner } from "@/lib/teamAuth";
import { sendTeamInviteEmail } from "@/lib/email";
import { revokeForFormerMember } from "@/lib/oauth/connections";
import { canHaveMembers, ensureOwnWorkspace, latestMembership, MAX_TEAM_MEMBERS, UNIQUE_VIOLATION } from "@/lib/workspaces";

export const runtime = "nodejs";

const ALREADY_INVITED = "An invite has already been sent to this email";

function jsonError(message: string, status = 400) {
  return NextResponse.json({ ok: false, error: message }, { status });
}

/**
 * POST /api/team/invite
 * Owner invites someone by email.
 *
 * This only records the invite. The invited person joins by accepting it while signed in
 * with that email (POST /api/team/invites), whether or not they already have an account,
 * and the answer here is the same in both cases.
 */
export async function POST(req: Request) {
  try {
    const result = await getTeamContext(req);
    if (!result.ok) return result.error;

    const { teamId, role } = result.ctx;
    const ownerCheck = requireOwner(role);
    if (ownerCheck) return ownerCheck;

    // Check team plan — only a running Team plan can invite members
    const { data: teamData } = await supabaseAdmin
      .from("teams")
      .select("plan, plan_status, name")
      .eq("id", teamId)
      .single();

    if (teamData?.plan !== "team") {
      return jsonError("Upgrade to Team plan to invite members", 403);
    }
    if (!canHaveMembers(teamData)) {
      return jsonError("Your Team plan isn't active. Update your billing in Settings to invite members.", 403);
    }

    const teamName = teamData.name || "ClipDash Team";

    // Get inviter's email for display in the invite email
    const { data: inviterData } = await supabaseAdmin.auth.admin.getUserById(result.ctx.userId);
    const inviterEmail = inviterData?.user?.email || "Your teammate";

    const body = await req.json().catch(() => ({}));
    const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";

    if (email.length > 254 || !/^[^\s@,;<>"]+@[^\s@,;<>"]+\.[^\s@,;<>"]+$/.test(email)) {
      return jsonError("Please provide a valid email address");
    }

    // Count current members + pending invites
    const { count: memberCount, error: memberCountErr } = await supabaseAdmin
      .from("team_members")
      .select("id", { count: "exact", head: true })
      .eq("team_id", teamId);

    const { count: pendingCount, error: pendingCountErr } = await supabaseAdmin
      .from("team_invites")
      .select("id", { count: "exact", head: true })
      .eq("team_id", teamId)
      .eq("status", "pending");

    if (memberCountErr || pendingCountErr) {
      return jsonError("Couldn't check your team's size. Please try again.", 500);
    }

    const total = (memberCount ?? 0) + (pendingCount ?? 0);
    if (total >= MAX_TEAM_MEMBERS) {
      return jsonError(`Team is limited to ${MAX_TEAM_MEMBERS} members`);
    }

    // Check if email is already a member
    const { data: existingMembers } = await supabaseAdmin
      .from("team_members")
      .select("user_id")
      .eq("team_id", teamId);

    for (const m of existingMembers ?? []) {
      const { data: userData } = await supabaseAdmin.auth.admin.getUserById(m.user_id);
      if (userData?.user?.email?.toLowerCase() === email) {
        return jsonError("This person is already a team member");
      }
    }

    // Check if there's already a pending invite for this email
    const { data: existingInvite } = await supabaseAdmin
      .from("team_invites")
      .select("id")
      .eq("team_id", teamId)
      .eq("email", email)
      .eq("status", "pending")
      .maybeSingle();

    if (existingInvite) {
      return jsonError(ALREADY_INVITED);
    }

    const { error: inviteErr } = await supabaseAdmin.from("team_invites").insert({
      team_id: teamId,
      email,
      invited_by: result.ctx.userId,
    });

    if (inviteErr?.code === UNIQUE_VIOLATION) {
      // One row per team and email: someone who joined before and left is invited again on theirs.
      const { data: reopened, error: reopenErr } = await supabaseAdmin
        .from("team_invites")
        .update({ status: "pending", invited_by: result.ctx.userId, created_at: new Date().toISOString() })
        .eq("team_id", teamId)
        .eq("email", email)
        .eq("status", "accepted")
        .select("id");
      if (reopenErr) throw new Error(reopenErr.message);
      if (!reopened?.length) return jsonError(ALREADY_INVITED);
    } else if (inviteErr) {
      throw new Error(inviteErr.message);
    }

    const emailSent = await sendTeamInviteEmail(email, inviterEmail, teamName);

    return NextResponse.json({
      ok: true,
      message: "Invite sent",
      joined: false,
      email_sent: emailSent,
    });
  } catch (e: any) {
    console.error("POST /api/team/invite failed:", e?.message ?? e);
    return jsonError("Couldn't send the invite. Please try again.", 500);
  }
}

/**
 * DELETE /api/team/invite
 * Owner removes a member or cancels a pending invite
 * Query params: ?userId=xxx or ?inviteId=xxx
 */
export async function DELETE(req: Request) {
  try {
    const result = await getTeamContext(req);
    if (!result.ok) return result.error;

    const { teamId, role, userId: currentUserId } = result.ctx;
    const ownerCheck = requireOwner(role);
    if (ownerCheck) return ownerCheck;

    const url = new URL(req.url);
    const targetUserId = url.searchParams.get("userId");
    const inviteId = url.searchParams.get("inviteId");

    if (targetUserId) {
      // Cannot remove self (owner)
      if (targetUserId === currentUserId) {
        return jsonError("Cannot remove yourself as the team owner");
      }

      // Remove the member. Nothing else happens to someone who isn't in this team.
      const { data: removed, error: deleteErr } = await supabaseAdmin
        .from("team_members")
        .delete()
        .eq("team_id", teamId)
        .eq("user_id", targetUserId)
        .neq("role", "owner")
        .select("user_id");

      if (deleteErr) throw new Error(deleteErr.message);
      if (!removed?.length) {
        return jsonError("That person isn't a member of your team", 404);
      }
      await revokeForFormerMember(teamId, targetUserId); // the AI apps they connected to this workspace

      // They go back to the workspace they had. Only someone left without one gets their own;
      // if this fails, it is set up on their next visit (getTeamContext).
      const { membership, error: otherErr } = await latestMembership(targetUserId);
      if (!membership && !otherErr) await ensureOwnWorkspace(targetUserId);

      return NextResponse.json({ ok: true, message: "Member removed" });
    }

    if (inviteId) {
      // Cancel a pending invite
      const { error: deleteErr } = await supabaseAdmin
        .from("team_invites")
        .delete()
        .eq("id", inviteId)
        .eq("team_id", teamId)
        .eq("status", "pending");

      if (deleteErr) throw new Error(deleteErr.message);

      return NextResponse.json({ ok: true, message: "Invite cancelled" });
    }

    return jsonError("Provide userId or inviteId query parameter");
  } catch (e: any) {
    console.error("DELETE /api/team/invite failed:", e?.message ?? e);
    return jsonError("Something went wrong. Please try again.", 500);
  }
}
