/** How many posts a team has, counted the same way on the dashboard and on the list pages. Import-free so it can be unit-tested. */

type CountRow = { id: string; group_id?: string | null; status?: string | null };

/** Rows in these states still go out by themselves. A failed one does not: someone has to retry it. */
export const WAITING_STATUSES = ["scheduled", "posting", "ig_processing"];

/** Posts still on their way out: one per upload, however many platforms it goes to. */
export function countWaitingPosts(rows: CountRow[]): number {
  return new Set(rows.filter((r) => WAITING_STATUSES.includes(r.status ?? "")).map((r) => r.group_id || r.id)).size;
}

export const ROWS_PER_READ = 1000; // the database returns at most this many at once
const MAX_READS = 20;

/** Every row of a query, read a page at a time. Null when a read fails, so a wrong number is never shown. */
export async function readAllRows<T>(
  read: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: unknown }>
): Promise<T[] | null> {
  const all: T[] = [];
  for (let i = 0; i < MAX_READS; i++) {
    const { data, error } = await read(all.length, all.length + ROWS_PER_READ - 1);
    if (error || !data) return null;
    all.push(...data);
    if (data.length < ROWS_PER_READ) break;
  }
  return all;
}
