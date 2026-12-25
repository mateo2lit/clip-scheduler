import { NextResponse } from "next/server";
import type { User } from "@supabase/supabase-js";
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { getSessionUser } from "@/lib/teamAuth";
import { addTeamMember, canHaveMembers, hasLivePlan, latestMembership, MAX_TEAM_MEMBERS } from "@/lib/workspaces";

export const runtime = "nodejs";

const GONE = "This invite is no longer available. Ask the team owner to send a new one.";

function jsonError(message: string, status: number) {
  return NextResponse.json({ ok: false, error: message }, { status });
}

/** The address invites are matched on: the session's own, and only once it is confirmed. */
function confirmedEmail(user: User): string | null {
  return user.email && user.email_confirmed_at ? user.email.toLowerCase() : null;
}

const UNCONFIRMED = "Confirm your email address first, then open your invites again.";

async function isMember(teamId: string, userId: string): Promise<boolean> {
  const { data, error } = await supabaseAdmin
    .from("team_members")
    .select("user_id")
    .eq("team_id", teamId)
    .eq("user_id", userId)
    .limit(1);
  if (error) throw new Error(error.message);
  return !!data?.length;
}

/**
 * GET /api/team/invites
 * The signed-in user's pending invites, the team they work in now, and whether a team they
 * own has a running subscription (joining another team doesn't cancel it).
 */
export async function GET(req: Request) {
  try {
    const session = await getSessionUser(req);
    if (!session.ok) return session.error;
    const { user } = session;

    const email = confirmedEmail(user);
    if (!email) return jsonError(UNCONFIRMED, 403);

    const [invitesRes, ownedRes, current] = await Promise.all([
      supabaseAdmin
        .from("team_invites")
        .select("id, team_id, invited_by, created_at")
        .eq("email", email)
        .eq("status", "pending")
        .order("created_at", { ascending: false }),
      supabaseAdmin.from("teams").select("id, plan_status, stripe_subscription_id").eq("owner_id", user.id),
      latestMembership(user.id),
    ]);
    if (invitesRes.error) throw new Error(invitesRes.error.message);
    if (ownedRes.error) throw new Error(ownedRes.error.message);
    if (current.error) throw new Error(current.error);

    const invites = invitesRes.data ?? [];
    const teamIds = [...new Set([...invites.map((i) => i.team_id), ...(current.membership ? [current.membership.team_id] : [])])];
    const names = new Map<string, string>();
    if (teamIds.length > 0) {
      const { data: teams, error } = await supabaseAdmin.from("teams").select("id, name").in("id", teamIds);
      if (error) throw new Error(error.message);
      for (const t of teams ?? []) names.set(t.id, t.name);
    }

    const inviterEmails = new Map<string, string | null>();
    for (const id of new Set(invites.map((i) => i.invited_by))) {
      const { data } = await supabaseAdmin.auth.admin.getUserById(id);
      inviterEmails.set(id, data?.user?.email ?? null);
    }

    return NextResponse.json({
      ok: true,
      email,
      invites: invites.map((i) => ({
        id: i.id,
        teamName: names.get(i.team_id) ?? "My Team",
        invitedBy: inviterEmails.get(i.invited_by) ?? null,
        createdAt: i.created_at,
      })),
      ownPlanRunning: (ownedRes.data ?? []).some(hasLivePlan),
      currentTeam: current.membership
        ? { name: names.get(current.membership.team_id) ?? "My Team", role: current.membership.role }
        : null,
    });
  } catch (e: any) {
    console.error("GET /api/team/invites failed:", e?.message ?? e);
    return jsonError("Couldn't load your invites. Please try again.", 500);
  }
}

/**
 * POST /api/team/invites { inviteId, action: "accept" | "decline" }
 *
 * Accepting adds a membership and changes nothing else: the user's own workspace, posts,
 * accounts and subscription stay as they are. Works once per invite.
 */
export async function POST(req: Request) {
  try {
    const session = await getSessionUser(req);
    if (!session.ok) return session.error;
    const { user } = session;

    const email = confirmedEmail(user);
    if (!email) return jsonError(UNCONFIRMED, 403);

    const body = await req.json().catch(() => ({}));
    const inviteId = body?.inviteId;
    const action = body?.action;
    if (typeof inviteId !== "string" || !/^[0-9a-f-]{36}$/i.test(inviteId) || (action !== "accept" && action !== "decline")) {
      return jsonError("Missing inviteId or action", 400);
    }

    // Every query below is tied to the session's email: another person's invite is "not found".
    const { data: invite, error: inviteErr } = await supabaseAdmin
      .from("team_invites")
      .select("id, team_id, status")
      .eq("id", inviteId)
      .eq("email", email)
      .maybeSingle();
    if (inviteErr) throw new Error(inviteErr.message);
    if (!invite) return jsonError(GONE, 404);

    if (action === "decline") {
      const { error } = await supabaseAdmin
        .from("team_invites")
        .delete()
        .eq("id", invite.id)
        .eq("email", email)
        .eq("status", "pending");
      if (error) throw new Error(error.message);
      return NextResponse.json({ ok: true, message: "Invite declined" });
    }

    const joined = () => NextResponse.json({ ok: true, message: "You joined the team", teamId: invite.team_id });

    if (invite.status !== "pending") {
      return (await isMember(invite.team_id, user.id)) ? joined() : jsonError(GONE, 404);
    }

    // The plan and the team size may have changed since the invite was sent
    const { data: team, error: teamErr } = await supabaseAdmin
      .from("teams")
      .select("plan, plan_status")
      .eq("id", invite.team_id)
      .maybeSingle();
    if (teamErr) throw new Error(teamErr.message);
    if (!team) return jsonError(GONE, 404);
    if (!canHaveMembers(team)) {
      return jsonError("This team doesn't have an active Team plan right now, so it can't add people. Ask the team owner to check their plan.", 403);
    }

    if (!(await isMember(invite.team_id, user.id))) {
      const { count, error } = await supabaseAdmin
        .from("team_members")
        .select("user_id", { count: "exact", head: true })
        .eq("team_id", invite.team_id);
      if (error) throw new Error(error.message);
      if ((count ?? 0) >= MAX_TEAM_MEMBERS) {
        return jsonError(`This team is full (${MAX_TEAM_MEMBERS} members). Ask the team owner to make room.`, 403);
      }
    }

    // Use the invite up first: of two clicks, or an accept and a cancel, only one gets it
    const { data: claimed, error: claimErr } = await supabaseAdmin
      .from("team_invites")
      .update({ status: "accepted" })
      .eq("id", invite.id)
      .eq("email", email)
      .eq("status", "pending")
      .select("id");
    if (claimErr) throw new Error(claimErr.message);
    if (!claimed?.length) {
      // The other click may still be adding the membership
      for (let i = 0; i < 4; i++) {
        if (await isMember(invite.team_id, user.id)) return joined();
        await new Promise((resolve) => setTimeout(resolve, 250));
      }
      return jsonError(GONE, 409);
    }

    const { error: memberErr } = await addTeamMember(invite.team_id, user.id, "member");
    if (memberErr) {
      // Not joined, so the invite stays usable
      await supabaseAdmin.from("team_invites").update({ status: "pending" }).eq("id", invite.id);
      throw new Error(memberErr);
    }

    return joined();
  } catch (e: any) {
    console.error("POST /api/team/invites failed:", e?.message ?? e);
    return jsonError("Something went wrong. Please try again.", 500);
  }
}
