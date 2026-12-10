// Small decisions the upload page makes, kept here so they can be tested without the page.

/** A vertical conversion or overlay burn still unfinished after this long is given up on. */
export const JOB_POLL_CEILING_MS = 15 * 60_000;

/** Shown in the existing failure state when a job is given up on. */
export const JOB_TOO_LONG_MESSAGE = "This took too long. Please try again.";

/** When polling for `jobId` began: kept while the same job is polled, restarted for a new one. */
export function pollStartFor(prev: { jobId: string; startedAt: number } | null, jobId: string, now: number) {
  return prev && prev.jobId === jobId ? prev : { jobId, startedAt: now };
}

/** True once a job polled since `startedAt` has gone past the ceiling. */
export function jobPollTimedOut(startedAt: number, now: number, ceilingMs: number = JOB_POLL_CEILING_MS): boolean {
  return now - startedAt >= ceilingMs;
}

/**
 * Whether the draft being edited may be deleted after scheduling its replacement rows: only when
 * every new row was created. On a partial failure the draft (with every platform's settings) stays.
 */
export function mayDeleteEditedDraft(rowsAttempted: number, rowsFailed: number): boolean {
  return rowsAttempted > 0 && rowsFailed === 0;
}
