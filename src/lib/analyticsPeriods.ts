// Splits one analytics fetch into the selected period and the period just before it.
// The comparison ("vs prev period") needs posts from twice the selected window. For 24h, 1w
// and 1m one 60-day fetch covers both, so the page makes one request instead of two. For 1y
// there is no data for the year before, so there is no comparison rather than an empty one.

export type AnalyticsRange = "24h" | "1w" | "1m" | "1y";

const DAY_MS = 24 * 60 * 60 * 1000;

export const RANGE_MS: Record<AnalyticsRange, number> = {
  "24h": DAY_MS,
  "1w": 7 * DAY_MS,
  "1m": 30 * DAY_MS,
  "1y": 365 * DAY_MS,
};

/** The 60-day window the metrics API serves for range=2m. */
const COMPARISON_FETCH_MS = 60 * DAY_MS;

/** Which range to ask /api/analytics/metrics for so one response covers this view. */
export function fetchRangeFor(range: AnalyticsRange): string {
  return 2 * RANGE_MS[range] <= COMPARISON_FETCH_MS ? "2m" : range;
}

type Dated = { postedAt: string };

/**
 * Current period: posted within the last window. Previous period: posted in the window
 * before that. `previous` is null when the fetched data cannot cover it.
 */
export function splitPeriods<T extends Dated>(
  metrics: T[],
  range: AnalyticsRange,
  now: number,
): { current: T[]; previous: T[] | null } {
  // A range fetched on its own is already limited to its window by the API.
  if (fetchRangeFor(range) !== "2m") return { current: metrics, previous: null };
  const windowMs = RANGE_MS[range];
  const currentStart = now - windowMs;
  const current = metrics.filter((m) => new Date(m.postedAt).getTime() >= currentStart);
  const previousStart = now - 2 * windowMs;
  const previous = metrics.filter((m) => {
    const t = new Date(m.postedAt).getTime();
    return t >= previousStart && t < currentStart;
  });
  return { current, previous };
}

export type MetricTotals = { views: number; likes: number; comments: number; shares: number };

export function sumTotals(metrics: { views: number | null; likes: number | null; comments: number | null; shares?: number }[]): MetricTotals {
  return {
    views: metrics.reduce((s, m) => s + (m.views ?? 0), 0),
    likes: metrics.reduce((s, m) => s + (m.likes ?? 0), 0),
    comments: metrics.reduce((s, m) => s + (m.comments ?? 0), 0),
    shares: metrics.reduce((s, m) => s + (m.shares ?? 0), 0),
  };
}
