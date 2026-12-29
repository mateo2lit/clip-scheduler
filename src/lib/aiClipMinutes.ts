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
export async function minutesUsedThisMonth(db: Db, teamId: string, exceptJobId?: string): Promise<number | null> {
  const startOfMonth = new Date();
  startOfMonth.setUTCDate(1);
  startOfMonth.setUTCHours(0, 0, 0, 0);
  const pageSize = 500;
  let used = 0;
  for (let offset = 0; ; offset += pageSize) {
    let query = db.from("ai_clip_jobs")
      .select("source_duration_minutes")
      .eq("team_id", teamId)
      .neq("status", "failed")
      .gte("created_at", startOfMonth.toISOString());
    if (exceptJobId) query = query.neq("id", exceptJobId);
    const { data, error } = await query.order("id").range(offset, offset + pageSize - 1);
    if (error || !Array.isArray(data)) return null;
    for (const row of data) {
      const minutes = Number(row.source_duration_minutes ?? 0);
      if (!Number.isFinite(minutes) || minutes < 0) return null;
      used += minutes;
    }
    if (data.length < pageSize) break;
  }
  return +used.toFixed(8);
}

export function tooLongMessage(minutes: number, left: number): string {
  return `This video is ${Math.ceil(minutes)} minutes long, and your team has ${Math.max(0, Math.floor(left))} minutes of AI Clips left this month. No minutes were used. Try a shorter video.`;
}
