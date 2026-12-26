/**
 * How many video jobs one team may have on the go. Every job is a runner shared by all customers,
 * so without a cap one account could make everybody else wait.
 *
 * Import-free so it can be unit-tested standalone (scripts/test-video-job-limits.mjs).
 */
export const MAX_ACTIVE_JOBS = {
  // Link imports and Drive/Dropbox imports share this table and this number.
  import_jobs: 5,
  vertical_conversions: 3,
  // One AI Clips job makes up to 10 clips, and people caption all of them at once.
  ai_clip_burn_jobs: 20,
} as const;

/** A job older than this has passed its runner's time limit; it no longer holds a place. */
const ACTIVE_WINDOW_MS = 60 * 60 * 1000;
/** Caption renders count as failed after 20 minutes everywhere else (RENDER_TIMEOUT_MS in renderGate.ts). */
const CAPTION_WINDOW_MS = 20 * 60 * 1000;

type Db = { from(table: string): any };
type JobTable = keyof typeof MAX_ACTIVE_JOBS;

/** The answer (status 429) for a team at its limit. */
export const ACTIVE_JOB_LIMIT_MESSAGE: Record<JobTable, string> = {
  import_jobs: `You already have ${MAX_ACTIVE_JOBS.import_jobs} imports running. Wait for one to finish, then try again.`,
  vertical_conversions: `You already have ${MAX_ACTIVE_JOBS.vertical_conversions} conversions running. Wait for one to finish, then try again.`,
  ai_clip_burn_jobs: `You already have ${MAX_ACTIVE_JOBS.ai_clip_burn_jobs} captioned clips rendering. Wait for one to finish, then try again.`,
};

/** The team's active jobs, oldest first, at most the limit; null when they can't be read. */
async function activeJobIds(db: Db, table: JobTable, teamId: string): Promise<string[] | null> {
  const max = MAX_ACTIVE_JOBS[table];
  const windowMs = table === "ai_clip_burn_jobs" ? CAPTION_WINDOW_MS : ACTIVE_WINDOW_MS;
  const { data, error } = await db
    .from(table)
    .select("id")
    .eq("team_id", teamId)
    .not("status", "in", "(done,failed)")
    .gte("created_at", new Date(Date.now() - windowMs).toISOString())
    .order("created_at", { ascending: true })
    .order("id", { ascending: true })
    .limit(max);
  if (error) {
    console.error(`[jobs] could not count active ${table}:`, error.message);
    return null;
  }
  return Array.isArray(data) ? data.map((row: { id: string }) => row.id) : [];
}

/**
 * Before creating a job: true when the team is at its limit. Refuses the usual case without
 * leaving a row behind. A failed count is not a reason to refuse a job.
 */
export async function atActiveJobLimit(db: Db, table: JobTable, teamId: string): Promise<boolean> {
  const ids = await activeJobIds(db, table, teamId);
  return ids !== null && ids.length >= MAX_ACTIVE_JOBS[table];
}

/**
 * After creating a job and before starting it: requests sent at the same moment all pass the check
 * above, so the oldest ones keep their place and a job past the limit is closed. True when this
 * job was closed; answer 429 and start nothing.
 */
export async function closeJobOverLimit(db: Db, table: JobTable, teamId: string, jobId: string): Promise<boolean> {
  const ids = await activeJobIds(db, table, teamId);
  if (ids === null || ids.length < MAX_ACTIVE_JOBS[table] || ids.includes(jobId)) return false;
  const { error } = await db
    .from(table)
    .update({ status: "failed", error: ACTIVE_JOB_LIMIT_MESSAGE[table] })
    .eq("id", jobId);
  if (error) console.error(`[jobs] could not close a ${table} job over the limit:`, error.message);
  return true;
}

/** The answer (status 410, code "file_removed") when a job's video was deleted. */
export const VIDEO_REMOVED_MESSAGE = "This video was removed from storage. Upload it again to use it.";

/**
 * After creating a job and before starting it: the video may have been deleted since it was checked.
 * Deleting marks the upload and then looks for jobs (uploadDeletion.ts), so with this second look one
 * of the two always sees the other. True when this job was closed; answer 410 and start nothing. When
 * the upload can't be read the job goes on: most likely nothing happened to the video.
 */
export async function closeJobWithoutVideo(
  db: Db,
  table: "vertical_conversions" | "overlay_burn_jobs" | "ai_clip_burn_jobs",
  teamId: string,
  jobId: string,
  uploadId: string
): Promise<boolean> {
  const { data: upload, error } = await db
    .from("uploads")
    .select("storage_deleted")
    .eq("id", uploadId)
    .eq("team_id", teamId)
    .maybeSingle();
  if (error) console.error(`[jobs] second upload lookup for ${table} failed:`, error.message);
  if (upload?.storage_deleted !== true) return false;
  const { error: closeError } = await db
    .from(table)
    .update({ status: "failed", error: VIDEO_REMOVED_MESSAGE })
    .eq("id", jobId);
  if (closeError) console.error(`[jobs] could not close a ${table} job without a video:`, closeError.message);
  return true;
}
