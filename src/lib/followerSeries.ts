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

const FOLLOWER_PLATFORMS: Record<string, string> = {
  youtube: "YouTube", tiktok: "TikTok", instagram: "Instagram", facebook: "Facebook", bluesky: "Bluesky", x: "X", pinterest: "Pinterest",
};

/** Says which connected accounts have no follower count, so a total that leaves them out doesn't look complete. */
export function followerNotes(accounts: { id: string; provider: string }[], snapshots: FollowerSnapshot[]): string[] {
  const counted = new Set(snapshots.map((s) => s.platform_account_id));
  const notes: string[] = [];
  for (const [platform, name] of Object.entries(FOLLOWER_PLATFORMS)) {
    const own = accounts.filter((a) => a.provider === platform);
    const missing = own.filter((a) => !counted.has(a.id)).length;
    if (missing === 0) continue;
    if (platform === "tiktok") {
      notes.push("TikTok followers aren't included. TikTok only shares that number after an extra approval that ClipDash doesn't have yet.");
    } else if (own.length === 1) {
      notes.push(`${name} followers aren't included, because no count was collected in this period.`);
    } else {
      notes.push(`${name}: ${missing} of ${own.length} accounts aren't included, because no count was collected in this period.`);
    }
  }
  return notes;
}
