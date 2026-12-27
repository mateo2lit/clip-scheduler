import { hasWorkspaceSeat } from "@/lib/memberAccess";
import { NextResponse } from "next/server";
import type { User } from "@supabase/supabase-js";
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { API_KEY_REFUSED_MESSAGE, hasClientIdClaim, isApiKeyToken, isConnectionToken, OAUTH_TOKEN_REFUSED_MESSAGE } from "@/lib/jwtClaims";
import { saveSignupSource } from "@/lib/saveSignupSource";
import { ensureOwnWorkspace, latestMembership, type TeamRole } from "@/lib/workspaces";

type TeamContext = {
  userId: string;
  teamId: string;
  role: TeamRole;
};

type TeamContextResult =
  | { ok: true; ctx: TeamContext }
  | { ok: false; error: NextResponse };

type SessionUserResult =
  | { ok: true; user: User }
  | { ok: false; error: NextResponse };

function refuse(message: string, status: number): { ok: false; error: NextResponse } {
  return { ok: false, error: NextResponse.json({ ok: false, error: message }, { status }) };
}

/** The signed-in user behind a request, whether or not they have a team. */
export async function getSessionUser(req: Request): Promise<SessionUserResult> {
  const authHeader =
    req.headers.get("authorization") || req.headers.get("Authorization") || "";
  const token = authHeader.startsWith("Bearer ")
    ? authHeader.slice(7).trim()
    : "";

  // API keys work only on /api/v1 and /api/mcp; refuse them before asking Supabase.
  if (isApiKeyToken(token)) return refuse(API_KEY_REFUSED_MESSAGE, 401);
  if (isConnectionToken(token)) return refuse(OAUTH_TOKEN_REFUSED_MESSAGE, 401);

  if (!token) return refuse("Missing Authorization token", 401);

  const { data: userData, error: userErr } =
    await supabaseAdmin.auth.getUser(token);

  if (userErr || !userData?.user?.id) return refuse("Invalid or expired session", 401);

  // Tokens issued to OAuth clients (client_id claim) are not website sessions.
  if (hasClientIdClaim(token)) return refuse(OAUTH_TOKEN_REFUSED_MESSAGE, 401);

  return { ok: true, user: userData.user };
}

export async function getTeamContext(req: Request, options: { leaving?: boolean } = {}): Promise<TeamContextResult> {
  const session = await getSessionUser(req);
  if (!session.ok) return session;

  const { user } = session;
  const { membership, error } = await latestMembership(user.id);

  // A failed read is not "no team": never create a workspace because of one.
  if (error) {
    console.error("[team] could not read the membership:", error);
    return refuse("Couldn't load your workspace. Please try again.", 500);
  }

  if (membership) {
    if (membership.role !== "owner" && !options.leaving) {
      const {data, error: planError} = await supabaseAdmin.from("teams").select("plan, plan_status")
        .eq("id",membership.team_id).maybeSingle();
      if (planError || !data) return refuse("Couldn’t check workspace access. Try again.",500);
      if (!hasWorkspaceSeat(membership.role,data)) {
        return { ok:false, error: NextResponse.json({
          ok:false, code:"team_paused", error:"Your access is paused until the workspace returns to Team."
        }, { status:403, headers:{"Cache-Control":"no-store"} }) };
      }
    }
    return { ok: true, ctx: { userId: user.id, teamId: membership.team_id, role: membership.role } };
  }

  // Everyone with a confirmed account has a workspace. Someone without one (sign-up was cut
  // short, or the team they were in is gone) gets it here, on their first request.
  if (user.email_confirmed_at || user.confirmed_at) {
    const workspace = await ensureOwnWorkspace(user.id);
    if (!workspace) return refuse("Couldn't set up your workspace. Please try again.", 500);
    if (workspace.created) await saveSignupSource(workspace.teamId, user);
    return { ok: true, ctx: { userId: user.id, teamId: workspace.teamId, role: "owner" } };
  }

  return refuse("No team found for user", 403);
}

export function requireOwner(role: string): NextResponse | null {
  if (role !== "owner") {
    return NextResponse.json(
      { ok: false, error: "Only the team owner can perform this action" },
      { status: 403 }
    );
  }
  return null;
}

export function requireOwnerOrAdmin(role: string): NextResponse | null {
  if (role !== "owner" && role !== "admin") {
    return NextResponse.json(
      { ok: false, error: "Only owners and admins can perform this action" },
      { status: 403 }
    );
  }
  return null;
}
