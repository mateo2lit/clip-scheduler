type Team = { plan_status?: string | null; trial_ends_at?: string | null; stripe_subscription_id?: string | null };
type Db = { from(name: string): any };
export const FREE_X_LINK = "X posts with links require a plan. Remove the link or start your trial.";

// The reservation trigger runs on edits and retries too. Keep its internal
// names out of user-facing error messages on all three paths.
export function freePostRefusal(code: string) {
  switch (code) {
    case "free_posts_used":
      return { status: 403, error: "All three free posts are used or scheduled. Check Scheduled or start your 7-day trial in Settings." };
    case "free_x_link":
      return { status: 403, error: FREE_X_LINK };
    case "free_post_changed":
      return { status: 409, error: "This account can’t join the original group. Schedule it as a separate post." };
    case "free_post_duplicate":
      return { status: 409, error: "This video is already scheduled or posted to that account. Check Scheduled and Posted before trying again." };
    default:
      return null;
  }
}

export function introductory(team: Team | null) {
  return !!team && (team.plan_status === "inactive" || (team.plan_status == null && "stripe_subscription_id" in team)) && !team.trial_ends_at && !team.stripe_subscription_id;
}

// Null when there are no free posts: the team has or had a plan, or the
// migration hasn't run. Any other failed read throws, because not knowing must
// never fail a post or remove an uploaded video.
export async function readFreeSlots(db: Db, teamId: string, team: Team | null) {
  if (!introductory(team)) return null;
  const { data, error } = await db.from("free_post_slots").select("batch,post_id").eq("team_id", teamId);
  if (!error && Array.isArray(data)) return data as {batch:string; post_id:string}[];
  if (error && ["42P01", "PGRST205"].includes(error.code)) return null;
  throw new Error("Couldn't check your free posts. Please try again.");
}

export async function freeSlots(db: Db, teamId: string, team: Team | null) {
  try { return await readFreeSlots(db, teamId, team); } catch { return null; }
}

const remainingOf = (slots: {batch:string}[] | null) =>
  slots ? Math.max(0, 3 - new Set(slots.map(row => row.batch)).size) : 0;

export async function readFreeRemaining(db: Db, teamId: string, team: Team | null) {
  return remainingOf(await readFreeSlots(db, teamId, team));
}

export async function freeRemaining(db: Db, teamId: string, team: Team | null) {
  return remainingOf(await freeSlots(db, teamId, team));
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
