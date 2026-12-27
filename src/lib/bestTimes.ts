// Which day and time of day an account's posts do best at. One lucky post proves nothing, so a
// slot only counts with several posts in it, and nothing is recommended from a handful of posts.

import type { Countable } from "./engagement";

export type TimedPost = Countable & { platform: string; postedAt: string };

/** Posts needed before any time is recommended. */
export const MIN_POSTS = 20;
/** Posts needed in one slot before it is coloured. */
export const MIN_PER_SLOT = 3;
export const HOURS_PER_SLOT = 4;
export const SLOTS_PER_DAY = 24 / HOURS_PER_SLOT;

/** Newer posts are still collecting views, so comparing them with older ones isn't fair. */
const SETTLED_MS = 48 * 60 * 60 * 1000;

export type TimeSlot = {
  posts: number;
  /** 1 = the account's usual result, 2 = twice that. Null with fewer than MIN_PER_SLOT posts. */
  score: number | null;
};

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

/** `slots[day][slot]`, day 0 = Sunday, in the time zone of the device it runs on. */
export function bestTimes(posts: TimedPost[], now: number): { slots: TimeSlot[][]; settledPosts: number; enough: boolean } {
  const settled = posts.filter((p) => now - new Date(p.postedAt).getTime() >= SETTLED_MS);

  // Compare each post with the usual result on its own platform: by views, or by likes and
  // comments where the platform doesn't report views.
  const byPlatform = new Map<string, TimedPost[]>();
  for (const p of settled) byPlatform.set(p.platform, [...(byPlatform.get(p.platform) ?? []), p]);

  const grid: number[][][] = Array.from({ length: 7 }, () => Array.from({ length: SLOTS_PER_DAY }, () => []));
  for (const group of byPlatform.values()) {
    const hasViews = group.some((p) => p.views !== null);
    const measured = group.filter((p) => (hasViews ? p.views !== null : p.likes !== null && p.comments !== null));
    const valueOf = (p: TimedPost) => (hasViews ? p.views! : p.likes! + p.comments!);
    const usual = Math.max(median(measured.map(valueOf)), 1);
    for (const p of measured) {
      const d = new Date(p.postedAt);
      grid[d.getDay()][Math.floor(d.getHours() / HOURS_PER_SLOT)].push(valueOf(p) / usual);
    }
  }

  const slots = grid.map((day) =>
    day.map((scores) => ({ posts: scores.length, score: scores.length >= MIN_PER_SLOT ? median(scores) : null }))
  );
  const enough = settled.length >= MIN_POSTS && slots.some((day) => day.some((s) => s.score !== null));
  return { slots, settledPosts: settled.length, enough };
}
