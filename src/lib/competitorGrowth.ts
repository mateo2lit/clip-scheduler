export type CompetitorSnapshot = { follower_count: number; post_count: number; snapshot_date: string };

const DAY_MS = 24 * 60 * 60 * 1000;

/** YYYY-MM-DD, `days` before `now`. */
export const daysAgo = (days: number, now: number): string => new Date(now - days * DAY_MS).toISOString().slice(0, 10);

/**
 * Change since the newest snapshot that is at least `days` old, or null when there is none or
 * the nearest one is more than a week older than that (it would describe a longer period).
 */
export function growthOver(current: number, snapshots: CompetitorSnapshot[], days: number, now: number): number | null {
  const latestAllowed = daysAgo(days, now);
  const earliestAllowed = daysAgo(days + 7, now);
  let base: CompetitorSnapshot | null = null;
  for (const s of snapshots) {
    if (s.snapshot_date > latestAllowed || s.snapshot_date < earliestAllowed) continue;
    if (!base || s.snapshot_date > base.snapshot_date) base = s;
  }
  return base ? current - base.follower_count : null;
}

/** "@Name " → "Name"; Bluesky handles are also lowercase domain names. */
export function cleanHandle(platform: string, handle: string): string {
  const clean = handle.trim().replace(/^@+/, "").trim();
  return platform === "bluesky" ? clean.toLowerCase() : clean;
}
