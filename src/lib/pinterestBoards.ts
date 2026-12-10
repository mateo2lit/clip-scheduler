// The boards of a connected Pinterest account: the composer's board picker (the team's first
// Pinterest account), the approval page's picker, and the approval's board check (one named
// account of the signed-in user, paging through the account's boards). The account's token is used
// here and never returned.
import { supabaseAdmin } from "@/lib/supabaseAdmin";

export type PinterestBoard = { id: string; name: string };
export type PinterestBoardsResult = { ok: true; boards: PinterestBoard[] } | { ok: false; status: number; error: string };
/** `board`: the board when the account has it, null when it does not (within the bound searched). */
export type PinterestBoardLookup = { ok: true; board: PinterestBoard | null } | { ok: false; status: number; error: string };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const PAGE_SIZE = 50;
/** findPinterestBoard reads at most this many pages (250 boards). */
const MAX_BOARD_PAGES = 5;
const DEFAULT_LOOKUP_TIMEOUT_MS = 8_000;
const NOT_CONNECTED = { ok: false as const, status: 404, error: "Pinterest not connected" };

type Scope = { teamId: string; accountId?: string | null; userId?: string | null };
type Page = { ok: true; boards: PinterestBoard[]; bookmark: string | null } | { ok: false; status: number; error: string };

/** The stored token of the scoped account, or null. */
async function accountToken(scope: Scope): Promise<string | null> {
  if (scope.accountId && (!UUID.test(scope.accountId) || !scope.userId)) return null;
  let query = supabaseAdmin.from("platform_accounts").select("access_token").eq("team_id", scope.teamId).eq("provider", "pinterest");
  if (scope.accountId) query = query.eq("id", scope.accountId).eq("user_id", scope.userId!);
  const { data: account } = await query.limit(1).maybeSingle<{ access_token: string | null }>();
  return account?.access_token || null;
}

/** One page of boards; `bookmark` is Pinterest's cursor for the next page (null on the last). */
async function boardsPage(token: string, bookmark: string | null, signal?: AbortSignal): Promise<Page> {
  const url = `https://api.pinterest.com/v5/boards?page_size=${PAGE_SIZE}${bookmark ? `&bookmark=${encodeURIComponent(bookmark)}` : ""}`;
  const res = await fetch(url, { headers: { Authorization: `Bearer ${token}` }, ...(signal ? { signal } : {}) });
  if (!res.ok) {
    const text = await res.text();
    return { ok: false, status: 502, error: `Pinterest boards fetch failed: ${res.status} ${text}` };
  }
  const data = await res.json();
  const boards = ((data?.items ?? []) as Array<{ id: unknown; name: unknown }>).map((b) => ({ id: String(b.id), name: String(b.name ?? "") }));
  return { ok: true, boards, bookmark: typeof data?.bookmark === "string" && data.bookmark ? data.bookmark : null };
}

/**
 * Boards of the team's Pinterest account `accountId` connected by `userId`, or, with no account id,
 * of the team's first Pinterest account (the composer's long-standing behaviour). First page only
 * (50 boards), the same list the pickers show.
 */
export async function fetchPinterestBoards(scope: Scope): Promise<PinterestBoardsResult> {
  const token = await accountToken(scope);
  if (!token) return NOT_CONNECTED;
  const page = await boardsPage(token, null);
  return page.ok ? { ok: true, boards: page.boards } : page;
}

/**
 * Looks for board `boardId` among the boards of the user's Pinterest account `accountId`, page by
 * page (Pinterest's bookmark cursor), until it is found, the boards end, or 5 pages (250 boards)
 * were read. The whole lookup is bounded by `timeoutMs`. Never throws: a failed or timed-out
 * lookup is `ok: false`.
 */
export async function findPinterestBoard(
  scope: { teamId: string; accountId: string; userId: string },
  boardId: string,
  opts: { timeoutMs?: number } = {},
): Promise<PinterestBoardLookup> {
  try {
    const token = await accountToken(scope);
    if (!token) return NOT_CONNECTED;
    const signal = AbortSignal.timeout(opts.timeoutMs ?? DEFAULT_LOOKUP_TIMEOUT_MS);
    let bookmark: string | null = null;
    for (let n = 0; n < MAX_BOARD_PAGES; n++) {
      const page = await boardsPage(token, bookmark, signal);
      if (!page.ok) return page;
      const board = page.boards.find((b) => b.id === boardId);
      if (board) return { ok: true, board };
      if (!page.bookmark) break;
      bookmark = page.bookmark;
    }
    return { ok: true, board: null };
  } catch {
    return { ok: false, status: 502, error: "Pinterest boards lookup failed" };
  }
}
