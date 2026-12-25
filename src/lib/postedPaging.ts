// The Posted page used to load every posted row (with descriptions and settings) at once.
// It now loads the list 50 rows at a time, newest first, and works out its header numbers
// from a separate query of just the few columns they need.

export const POSTED_PAGE_SIZE = 50;

/** Inclusive row range for Supabase's .range() when `loaded` rows are already shown. */
export function postedPageRange(loaded: number, pageSize = POSTED_PAGE_SIZE): { from: number; to: number } {
  return { from: loaded, to: loaded + pageSize - 1 };
}

/** A full page means there may be more; a short page is the end. */
export function postedHasMore(pageLength: number, pageSize = POSTED_PAGE_SIZE): boolean {
  return pageLength >= pageSize;
}

export type PostedSummaryRow = {
  id: string;
  group_id: string | null;
  provider: string | null;
  posted_at: string | null;
};

/**
 * Header numbers, counted the way the page groups posts: one upload per group (or per
 * ungrouped post), dated by its first row in posted_at-descending order.
 */
export function summarizePosted(rows: PostedSummaryRow[], now: Date): { uploads: number; platforms: number; thisMonth: number } {
  const groupDate = new Map<string, string | null>();
  for (const row of rows) {
    const key = row.group_id || row.id;
    if (!groupDate.has(key)) groupDate.set(key, row.posted_at);
  }
  const platforms = new Set(rows.map((r) => r.provider || "unknown")).size;
  let thisMonth = 0;
  for (const postedAt of groupDate.values()) {
    if (!postedAt) continue;
    const d = new Date(postedAt);
    if (d.getFullYear() === now.getFullYear() && d.getMonth() === now.getMonth()) thisMonth++;
  }
  return { uploads: groupDate.size, platforms, thisMonth };
}
