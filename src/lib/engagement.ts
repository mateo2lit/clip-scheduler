// Engagement rate = (likes + comments) / views. Facebook and Bluesky don't report views, and
// other platforms sometimes don't either, and Instagram leaves out likes the owner hides. null means
// "not reported", and a post with any of the three missing is left out of both sides of the sum. Client-safe: no imports.

export type Countable = { views: number | null; likes: number | null; comments: number | null };

/** Percentage over the posts whose views are known, or null when there is nothing to divide by. */
export function engagementRate(posts: Countable[]): number | null {
  let views = 0;
  let interactions = 0;
  for (const p of posts) {
    if (p.views === null || p.likes === null || p.comments === null) continue;
    views += p.views;
    interactions += p.likes + p.comments;
  }
  return views > 0 ? (interactions / views) * 100 : null;
}

/** How a number the platform doesn't report is written, on the page and in the exports. */
export const UNKNOWN = "--";

/** Total of the reported numbers, or null when there are none. */
export function knownTotal(values: (number | null | undefined)[]): number | null {
  const known = values.filter((v): v is number => typeof v === "number");
  return known.length > 0 ? known.reduce((sum, v) => sum + v, 0) : null;
}

/** Total of the reported views, or null when no post reports any. */
export function knownViews(posts: { views: number | null }[]): number | null {
  return knownTotal(posts.map((p) => p.views));
}

/**
 * Average views, likes and comments per post. Posts with unknown likes or comments are left out,
 * because they would pull the average down. Null when that leaves none.
 */
export function averageInteractions(posts: Countable[]): number | null {
  const known = posts.filter((p) => p.likes !== null && p.comments !== null);
  if (known.length === 0) return null;
  return Math.round(known.reduce((sum, p) => sum + (p.views ?? 0) + p.likes! + p.comments!, 0) / known.length);
}

/** Orders numbers from high to low (or low to high), with unknown ones last either way. */
export function compareKnown(a: number | null, b: number | null, ascending = false): number {
  if (a === null || b === null) return a === b ? 0 : a === null ? 1 : -1;
  return ascending ? a - b : b - a;
}

/** "2.35%" or "--". */
export function formatRate(rate: number | null, digits = 1): string {
  return rate === null ? UNKNOWN : `${rate.toFixed(digits)}%`;
}
