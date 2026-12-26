// Turns daily follower snapshots into the chart's series. A day with no snapshot for an account
// (the platform didn't answer that morning) keeps the account's last known count, so one failed
// fetch doesn't look like lost followers.

export type FollowerSnapshot = {
  platform_account_id: string;
  provider: string;
  follower_count: number;
  snapshot_date: string; // YYYY-MM-DD
};

export type FollowerDay = { date: string; total: number } & Record<string, number | string>;

/** `fromDate` is the first day to show; earlier snapshots only supply starting counts. */
export function followerSeries(
  snapshots: FollowerSnapshot[],
  fromDate: string
): { chartData: FollowerDay[]; latestTotals: Record<string, number> } {
  const sorted = [...snapshots].sort((a, b) => (a.snapshot_date < b.snapshot_date ? -1 : a.snapshot_date > b.snapshot_date ? 1 : 0));
  const lastKnown = new Map<string, FollowerSnapshot>();
  const chartData: FollowerDay[] = [];
  let latestTotals: Record<string, number> = {};

  for (let i = 0; i < sorted.length; ) {
    const date = sorted[i].snapshot_date;
    for (; i < sorted.length && sorted[i].snapshot_date === date; i++) {
      lastKnown.set(sorted[i].platform_account_id, sorted[i]);
    }
    if (date < fromDate) continue;
    latestTotals = {};
    let total = 0;
    for (const s of lastKnown.values()) {
      latestTotals[s.provider] = (latestTotals[s.provider] ?? 0) + s.follower_count;
      total += s.follower_count;
    }
    chartData.push({ ...latestTotals, date, total });
  }
  return { chartData, latestTotals };
}
