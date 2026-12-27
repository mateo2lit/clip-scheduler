/** What the dashboard says about accounts and upcoming posts. Import-free so it can be unit-tested. */

type AccountRow = {
  provider?: string | null;
  profile_name?: string | null;
  label?: string | null;
  needs_reconnect?: boolean;
};

/**
 * The accounts whose sign-in has run out, as "YouTube, TikTok (Main), TikTok (Clips)". The name is
 * added only where a platform is listed more than once.
 */
export function accountsToReconnect(
  accounts: AccountRow[] | null | undefined,
  platformName: (provider: string) => string
): string[] {
  const broken = (accounts ?? []).filter((a) => a.needs_reconnect === true && a.provider);
  const total = (accounts ?? []).reduce<Record<string, number>>((n, a) => {
    if (a.provider) n[a.provider] = (n[a.provider] ?? 0) + 1;
    return n;
  }, {});
  return broken.map((a) => {
    const name = a.label || a.profile_name;
    return total[a.provider!] > 1 && name ? `${platformName(a.provider!)} (${name})` : platformName(a.provider!);
  });
}

type PostRow = { id: string; group_id?: string | null; title?: string | null; provider?: string | null; scheduled_for: string; thumbnail_path?: string | null };

export type UpcomingPost = { id: string; title: string | null; scheduledFor: string; providers: string[]; thumbnailPath: string | null };

/** The next posts, one per upload however many platforms it goes to, soonest first. */
export function nextPosts(rows: PostRow[] | null | undefined, limit: number): UpcomingPost[] {
  const byGroup = new Map<string, UpcomingPost>();
  const sorted = [...(rows ?? [])].sort((a, b) => Date.parse(a.scheduled_for) - Date.parse(b.scheduled_for));
  for (const row of sorted) {
    const key = row.group_id || row.id;
    const provider = (row.provider ?? "").toLowerCase();
    const seen = byGroup.get(key);
    if (!seen) {
      byGroup.set(key, {
        id: key,
        title: row.title ?? null,
        scheduledFor: row.scheduled_for,
        providers: provider ? [provider] : [],
        thumbnailPath: row.thumbnail_path ?? null,
      });
      continue;
    }
    if (provider && !seen.providers.includes(provider)) seen.providers.push(provider);
    seen.title ??= row.title ?? null;
    seen.thumbnailPath ??= row.thumbnail_path ?? null;
  }
  return [...byGroup.values()].slice(0, limit);
}

/** "Today, 3:00 PM", "Tomorrow, 9:00 AM", "Fri, Jan 2, 9:00 AM" */
export function whenLabel(iso: string, now: Date): string {
  const at = new Date(iso);
  const time = at.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
  const dayOf = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const days = Math.round((dayOf(at) - dayOf(now)) / 86_400_000);
  if (days === 0) return `Today, ${time}`;
  if (days === 1) return `Tomorrow, ${time}`;
  return `${at.toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" })}, ${time}`;
}
