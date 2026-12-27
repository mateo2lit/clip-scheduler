// A failed payment while the subscription is still running keeps existing seats.
export function hasWorkspaceSeat(role: string, team?: {plan?: string | null; plan_status?: string | null} | null) {
  return role === "owner" || (team?.plan === "team" && ["active","trialing","past_due"].includes(team.plan_status ?? ""));
}
