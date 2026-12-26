// Engagement rate = (likes + comments) / views. Facebook and Bluesky don't report views, and
// other platforms sometimes don't either, so `views: null` means "not reported" and such posts
// are left out of both sides of the sum. Client-safe: no imports.

export type Countable = { views: number | null; likes: number; comments: number };

/** Percentage over the posts whose views are known, or null when there is nothing to divide by. */
export function engagementRate(posts: Countable[]): number | null {
  let views = 0;
  let interactions = 0;
  for (const p of posts) {
    if (p.views === null) continue;
    views += p.views;
    interactions += p.likes + p.comments;
  }
  return views > 0 ? (interactions / views) * 100 : null;
}

/** Total of the reported views, or null when no post reports any. */
export function knownViews(posts: { views: number | null }[]): number | null {
  const known = posts.filter((p) => p.views !== null);
  return known.length > 0 ? known.reduce((sum, p) => sum + (p.views ?? 0), 0) : null;
}

/** "2.35%" or "--". */
export function formatRate(rate: number | null, digits = 1): string {
  return rate === null ? "--" : `${rate.toFixed(digits)}%`;
}
