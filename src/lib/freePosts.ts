type Team = { plan_status?: string | null; trial_ends_at?: string | null; stripe_subscription_id?: string | null };
type Db = { from(name: string): any };

export function introductory(team: Team | null) {
  return !!team && (team.plan_status === "inactive" || (team.plan_status == null && "stripe_subscription_id" in team)) && !team.trial_ends_at && !team.stripe_subscription_id;
}

export async function freeSlots(db: Db, teamId: string, team: Team | null) {
  if (!introductory(team)) return null;
  try {
    const { data, error } = await db.from("free_post_slots").select("batch,post_id").eq("team_id", teamId);
    return error || !Array.isArray(data) ? null : data as {batch:string; post_id:string}[];
  } catch { return null; }
}

export async function freeRemaining(db: Db, teamId: string, team: Team | null) {
  const slots = await freeSlots(db, teamId, team);
  return slots ? Math.max(0, 3 - new Set(slots.map(row => row.batch)).size) : 0;
}

export function paidLink(post: any) {
  if (post.provider !== "x") return false;
  const fields = [post.title, post.description, post.text_post_content, post.x_settings?.description_override];
  return /https?[:/]|www\.|[\p{L}\p{N}-]+[.。．][\p{L}]{2,}/iu.test(JSON.stringify(fields).normalize("NFKC"));
}

export async function reserved(db: Db, post: any, team: Team | null) {
  if (paidLink(post)) return false;
  const rows = await freeSlots(db, post.team_id, team);
  return rows?.some(row => row.post_id === post.id) === true;
}
