/**
 * Follows an AI Clips job until the server says it is done or failed. There is no time limit here:
 * long videos really do take that long, and a job that died is closed by the server (the runner's
 * failure step, or the 3-hour stale check in aiClipJobStaleness.ts), so the page never has to guess.
 *
 * Deliberately import-free so it can be unit-tested standalone
 * (scripts/test-poll-job.mjs).
 */

export function pollDelayMs(elapsedMs: number): number {
  if (elapsedMs < 10 * 60_000) return 2_500;
  if (elapsedMs < 30 * 60_000) return 5_000;
  return 15_000;
}

type Clock = { now: () => number; wait: (ms: number) => Promise<void> };

const realClock: Clock = {
  now: () => Date.now(),
  wait: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
};

/** Calls onJob with every update, the final one included. Returns a function that stops it. */
export function pollJob<T extends { status: string }>(
  fetchJob: () => Promise<T | null>,
  onJob: (job: T) => void,
  clock: Clock = realClock,
): () => void {
  let stopped = false;
  void (async () => {
    const start = clock.now();
    while (!stopped) {
      await clock.wait(pollDelayMs(clock.now() - start));
      if (stopped) return;
      // A failed request says nothing about the job: try again next time
      const job = await fetchJob().catch(() => null);
      if (stopped || !job) continue;
      onJob(job);
      if (job.status === "done" || job.status === "failed") return;
    }
  })();
  return () => { stopped = true; };
}
