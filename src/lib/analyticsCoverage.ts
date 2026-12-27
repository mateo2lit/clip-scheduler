// Each platform is read newest first up to a cap, so a very active account may not be covered
// for the whole period. These helpers turn what the API reports about that into plain notes, and
// decide whether "vs prev period" can be shown. Client-safe.

import { RANGE_MS, fetchRangeFor, type AnalyticsRange } from "./analyticsPeriods";

export type AccountCoverage = {
  platform: string;
  accountName: string;
  /** Posts the numbers include for this account. */
  posts: number;
  /** True when older posts in the requested window were not read. */
  truncated: boolean;
  /** Date of the oldest post read, or null when none was. */
  oldest: string | null;
  /** True when the platform doesn't let ClipDash see views, so they are unknown rather than 0. */
  viewsRefused?: boolean;
  /** Set when these are saved numbers: when the platform was last asked. */
  checkedAt?: string;
};

/** True when posts dated on or after `start` were left out for this account. */
const cutsInto = (c: AccountCoverage, start: number): boolean =>
  c.truncated && (!c.oldest || new Date(c.oldest).getTime() > start);

const forFilter = (coverage: AccountCoverage[], platform: string) =>
  platform === "all" ? coverage : coverage.filter((c) => c.platform === platform);

const accountName = (c: AccountCoverage, labels: Record<string, string>) =>
  `${labels[c.platform] ?? c.platform}${c.accountName ? ` (${c.accountName})` : ""}`;

/** Lines about accounts whose numbers are incomplete, and why, for the selected period and platform. */
export function coverageNotes(
  coverage: AccountCoverage[],
  range: AnalyticsRange,
  platform: string,
  labels: Record<string, string>,
  now: number
): string[] {
  const start = now - RANGE_MS[range];
  const shown = forFilter(coverage, platform);
  const missingViews = shown
    .filter((c) => c.viewsRefused && c.posts > 0)
    .map((c) => `${accountName(c, labels)}: views are missing, not zero. Instagram only shares them after an extra approval that ClipDash doesn't have yet.`);
  const saved = shown
    .filter((c) => c.checkedAt)
    .map((c) => {
      const hours = Math.floor((now - new Date(c.checkedAt!).getTime()) / 3_600_000);
      const ago = hours < 1 ? "less than an hour ago" : hours === 1 ? "1 hour ago" : `${hours} hours ago`;
      return `${accountName(c, labels)}: numbers from ${ago}. They update every few hours.`;
    });
  const cut = shown
    .filter((c) => cutsInto(c, start))
    .map((c) => {
      const name = accountName(c, labels);
      if (!c.oldest) return `${name}: not all posts from this period could be read.`;
      const since = new Date(c.oldest).toLocaleDateString(undefined, { month: "short", day: "numeric" });
      return `${name}: covers only your latest posts, back to ${since}. Older posts in this period are not counted.`;
    });
  return [...cut, ...missingViews, ...saved];
}

/** False when the previous period is missing posts, which would make any growth figure wrong. */
export function canCompare(
  coverage: AccountCoverage[],
  range: AnalyticsRange,
  platform: string,
  now: number
): boolean {
  if (fetchRangeFor(range) !== "2m") return false;
  const previousStart = now - 2 * RANGE_MS[range];
  return !forFilter(coverage, platform).some((c) => cutsInto(c, previousStart));
}
