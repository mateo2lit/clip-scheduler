import { createHash } from "crypto";
import { supabaseAdmin } from "@/lib/supabaseAdmin";

/** People on one Team plan, the owner included. */
export const MAX_TEAM_MEMBERS = 5;

export type TeamRole = "owner" | "member" | "admin";

/** Postgres "unique_violation": the row is already there. */
export const UNIQUE_VIOLATION = "23505";

/** `plan_status` values during which Stripe still has a subscription that bills or will bill. */
const LIVE_PLAN_STATUSES = ["trialing", "active", "past_due"];

export function hasLivePlan(team: { plan_status?: string | null; stripe_subscription_id?: string | null }): boolean {
  return !!team.stripe_subscription_id && LIVE_PLAN_STATUSES.includes(team.plan_status ?? "");
}

/** True when a team may add people: on the Team plan, and the plan is running. */
export function canHaveMembers(team: { plan?: string | null; plan_status?: string | null } | null | undefined): boolean {
  return team?.plan === "team" && (team.plan_status === "active" || team.plan_status === "trialing");
}

/**
 * The same UUID for the same input, every time. Two requests that create the same row at once
 * then collide on the table's primary key instead of leaving two rows.
 */
function stableUuid(input: string): string {
  const h = createHash("sha256").update(input).digest("hex");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-8${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

/** Adds `userId` to a team. Being in it already counts as success. */
export async function addTeamMember(teamId: string, userId: string, role: TeamRole): Promise<{ error: string | null }> {
  const { error } = await supabaseAdmin.from("team_members").insert({
    id: stableUuid(`team-member:${teamId}:${userId}`),
    team_id: teamId,
    user_id: userId,
    role,
  });
  if (error && error.code !== UNIQUE_VIOLATION) return { error: error.message || "database error" };
  return { error: null };
}

/** The team the user joined last, which is the one they work in. `membership` is null when they have none. */
export async function latestMembership(
  userId: string
): Promise<{ membership: { team_id: string; role: TeamRole } | null; error: string | null }> {
  const { data, error } = await supabaseAdmin
    .from("team_members")
    .select("team_id, role")
    .eq("user_id", userId)
    .order("joined_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  return { membership: (data as any) ?? null, error: error ? error.message || "database error" : null };
}

/**
 * Puts a user who is in no team back into a workspace of their own: one they already own when
 * there is one (a running plan first, then the oldest), otherwise a new one. Safe to call
 * several times at once. Returns null when the database refused; calling again picks up where
 * it stopped.
 */
export async function ensureOwnWorkspace(userId: string): Promise<{ teamId: string; created: boolean } | null> {
  const { data: owned, error: ownedErr } = await supabaseAdmin
    .from("teams")
    .select("*")
    .eq("owner_id", userId)
    .order("created_at", { ascending: true });
  if (ownedErr) {
    console.error("[workspace] could not read owned teams:", ownedErr.message);
    return null;
  }

  const existing = (owned ?? []).find(hasLivePlan) ?? owned?.[0];
  let teamId: string | undefined = existing?.id;
  let created = false;

  if (!teamId) {
    teamId = stableUuid(`personal-team:${userId}`);
    const { error } = await supabaseAdmin.from("teams").insert({ id: teamId, name: "My Team", owner_id: userId });
    // The id is taken when a request running at the same time just created this very team.
    if (error && error.code !== UNIQUE_VIOLATION) {
      console.error("[workspace] could not create a team:", error.message);
      return null;
    }
    created = !error;
  }

  const { error: memberErr } = await addTeamMember(teamId, userId, "owner");
  if (memberErr) {
    console.error("[workspace] could not add the owner to their team:", memberErr);
    return null;
  }
  return { teamId, created };
}
