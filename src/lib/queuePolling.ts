/** How often the Scheduled page refreshes. Import-free so it can be unit-tested. */

type Row = { status: string; scheduled_for: string };

const BUSY_MS = 5_000;
const QUIET_MS = 60_000;
/** A post this close to its time can start at any moment. */
const DUE_SOON_MS = 2 * 60_000;

/** Every few seconds while something is happening or about to, once a minute otherwise. */
export function queueRefreshMs(posts: Row[], rendering: boolean, nowMs: number): number {
  const busy = rendering || posts.some((p) =>
    p.status === "posting" || p.status === "ig_processing" ||
    (p.status === "scheduled" && Date.parse(p.scheduled_for) - nowMs < DUE_SOON_MS)
  );
  return busy ? BUSY_MS : QUIET_MS;
}
