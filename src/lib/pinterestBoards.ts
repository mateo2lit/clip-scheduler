// Reads the boards and sections of one of the team's connected Pinterest accounts.
// Boards belong to one account: a Pin sent to another account's board is refused.

export type PinterestItem = { id: string; name: string };
export type PinterestList = { items: PinterestItem[]; truncated: boolean };

/** Pinterest's largest page. */
const PAGE_SIZE = 250;
/** Up to 1,000 boards or sections. */
const MAX_PAGES = 4;
/** No more pages are asked for after this long. */
const BUDGET_MS = 15_000;

export class PinterestReadError extends Error {
  constructor(public status: number) {
    super(`Pinterest answered HTTP ${status}`);
  }
}

/** Oldest connection first, so every place that has to pick "the first account" picks the same one. */
export function inConnectionOrder<T extends { id: string; created_at?: string | null }>(accounts: T[]): T[] {
  return [...accounts].sort(
    (a, b) => (a.created_at ?? "").localeCompare(b.created_at ?? "") || a.id.localeCompare(b.id)
  );
}

/** The team's Pinterest account with this id, or the first connected one when no id is given. */
export async function findPinterestAccount(
  db: any,
  teamId: string,
  accountId: string | null
): Promise<{ id: string; access_token: string } | null> {
  let query = db.from("platform_accounts").select("*").eq("team_id", teamId).eq("provider", "pinterest");
  if (accountId) query = query.eq("id", accountId);
  const { data, error } = await query;
  if (error) {
    // An account id that isn't a valid id is answered like an unknown one.
    if (accountId && error.code === "22P02") return null;
    throw new Error("Couldn't look up the Pinterest account. Please try again.");
  }
  const account = inConnectionOrder((data ?? []) as any[])[0];
  return account?.access_token ? { id: account.id, access_token: account.access_token } : null;
}

/** Reads every page of a Pinterest list. A later page failing keeps the pages already read. */
export async function readPinterestList(path: string, accessToken: string): Promise<PinterestList> {
  const startedAt = Date.now();
  const items: PinterestItem[] = [];
  let bookmark: string | null = null;
  for (let page = 1; ; page++) {
    const qs = new URLSearchParams({ page_size: String(PAGE_SIZE) });
    if (bookmark) qs.set("bookmark", bookmark);
    let json: any;
    try {
      const res = await fetch(`https://api.pinterest.com/v5/${path}?${qs}`, {
        headers: { Authorization: `Bearer ${accessToken}` },
      });
      if (!res.ok) throw new PinterestReadError(res.status);
      json = await res.json();
    } catch (e) {
      if (page === 1) throw e;
      return { items, truncated: true };
    }
    for (const it of json.items ?? []) items.push({ id: String(it.id), name: it.name });
    bookmark = json.bookmark || null;
    if (!bookmark) return { items, truncated: false };
    if (page >= MAX_PAGES || Date.now() - startedAt > BUDGET_MS) return { items, truncated: true };
  }
}

/** What to tell the user when Pinterest didn't return a list. `code` lets the page offer a reconnect link. */
export function pinterestReadProblem(e: unknown, what: "boards" | "board sections"): { error: string; code: string } {
  if (e instanceof PinterestReadError && e.status === 401) {
    return { error: "Your Pinterest login has expired. Reconnect Pinterest in Settings.", code: "reconnect" };
  }
  return { error: `Couldn't load your Pinterest ${what}. Please try again.`, code: "unavailable" };
}
