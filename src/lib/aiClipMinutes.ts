/**
 * The monthly AI Clips allowance, for checking a job's real length once it is known.
 * scripts/ai_clips_allowance.py applies the same rule on the runner (scripts/test-ai-clip-minutes.mjs
 * keeps the numbers equal).
 */
export const MONTHLY_MINUTES = 300;

/** Lengths are rounded and cut on the way, so a job may be this much longer than what is left. */
export const TOLERANCE_MINUTES = 1;

type Db = { from(table: string): any };

/** Minutes of the team's jobs this month, without failed ones and without `exceptJobId`. Null when unreadable. */
export async function minutesUsedThisMonth(db: Db, teamId: string, exceptJobId: string): Promise<number | null> {
  const startOfMonth = new Date();
  startOfMonth.setDate(1);
  startOfMonth.setHours(0, 0, 0, 0);
  const { data, error } = await db
    .from("ai_clip_jobs")
    .select("source_duration_minutes")
    .eq("team_id", teamId)
    .neq("status", "failed")
    .neq("id", exceptJobId)
    .gte("created_at", startOfMonth.toISOString());
  if (error) return null;
  return (data ?? []).reduce((sum: number, row: any) => sum + (row.source_duration_minutes ?? 0), 0);
}

export function tooLongMessage(minutes: number, left: number): string {
  return `This video is ${Math.ceil(minutes)} minutes long, and your team has ${Math.max(0, Math.floor(left))} minutes of AI Clips left this month. No minutes were used. Try a shorter video.`;
}
