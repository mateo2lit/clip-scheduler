// The approval's board check: is this board one of the boards of a Pinterest account that the
// signed-in user connected themselves? (The pickers read whole lists: src/lib/pinterestBoards.ts.)
// The account's token is used here and never returned.
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { isUuid } from "@/lib/apiV1/parse";
import type { PinterestItem } from "@/lib/pinterestBoards";

/** `board`: the board when the account has it, null when it does not (within the bound searched). */
export type PinterestBoardLookup = { ok: true; board: PinterestItem | null } | { ok: false; status: number; error: string };

/** The same bound as the pickers (up to 1,000 boards), so a board that can be picked is found here. */
const PAGE_SIZE = 250;
const MAX_PAGES = 4;
const DEFAULT_LOOKUP_TIMEOUT_MS = 8_000;

/** The stored token of the user's own Pinterest account in the team, or null. */
async function accountToken(scope: { teamId: string; accountId: string; userId: string }): Promise<string | null> {
  if (!isUuid(scope.accountId) || !scope.userId) return null;
  const { data: account } = await supabaseAdmin
    .from("platform_accounts")
    .select("access_token")
    .eq("team_id", scope.teamId)
    .eq("provider", "pinterest")
    .eq("id", scope.accountId)
    .eq("user_id", scope.userId)
    .limit(1)
    .maybeSingle<{ access_token: string | null }>();
  return account?.access_token || null;
}

/**
 * Looks for board `boardId` among the boards of the user's Pinterest account `accountId`, page by
 * page (Pinterest's bookmark cursor), until it is found, the boards end, or 4 pages (1,000 boards)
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
    if (!token) return { ok: false, status: 404, error: "Pinterest not connected" };
    const signal = AbortSignal.timeout(opts.timeoutMs ?? DEFAULT_LOOKUP_TIMEOUT_MS);
    let bookmark: string | null = null;
    for (let n = 0; n < MAX_PAGES; n++) {
      const qs = new URLSearchParams({ page_size: String(PAGE_SIZE) });
      if (bookmark) qs.set("bookmark", bookmark);
      const res: Response = await fetch(`https://api.pinterest.com/v5/boards?${qs}`, { headers: { Authorization: `Bearer ${token}` }, signal });
      if (!res.ok) return { ok: false, status: 502, error: `Pinterest answered HTTP ${res.status}` };
      const data: any = await res.json();
      const board = ((data?.items ?? []) as Array<{ id: unknown; name: unknown }>).find((b) => String(b.id) === boardId);
      if (board) return { ok: true, board: { id: String(board.id), name: String(board.name ?? "") } };
      bookmark = typeof data?.bookmark === "string" && data.bookmark ? data.bookmark : null;
      if (!bookmark) break;
    }
    return { ok: true, board: null };
  } catch {
    return { ok: false, status: 502, error: "Pinterest boards lookup failed" };
  }
}
