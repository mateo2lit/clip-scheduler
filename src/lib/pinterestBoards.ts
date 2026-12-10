// The boards of a connected Pinterest account: the composer's board picker (the team's first
// Pinterest account), the approval page's picker and the approval's board check (one named
// account of the signed-in user). The account's token is used here and never returned.
import { supabaseAdmin } from "@/lib/supabaseAdmin";

export type PinterestBoard = { id: string; name: string };
export type PinterestBoardsResult = { ok: true; boards: PinterestBoard[] } | { ok: false; status: number; error: string };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Boards of the team's Pinterest account `accountId` connected by `userId`, or, with no account id,
 * of the team's first Pinterest account (the composer's long-standing behaviour). First page only
 * (50 boards), the same list the pickers show.
 */
export async function fetchPinterestBoards(scope: { teamId: string; accountId?: string | null; userId?: string | null }): Promise<PinterestBoardsResult> {
  const notConnected: PinterestBoardsResult = { ok: false, status: 404, error: "Pinterest not connected" };
  if (scope.accountId && (!UUID.test(scope.accountId) || !scope.userId)) return notConnected;
  let query = supabaseAdmin.from("platform_accounts").select("access_token").eq("team_id", scope.teamId).eq("provider", "pinterest");
  if (scope.accountId) query = query.eq("id", scope.accountId).eq("user_id", scope.userId!);
  const { data: account } = await query.limit(1).maybeSingle<{ access_token: string | null }>();
  if (!account?.access_token) return notConnected;

  const res = await fetch("https://api.pinterest.com/v5/boards?page_size=50", {
    headers: { Authorization: `Bearer ${account.access_token}` },
  });
  if (!res.ok) {
    const text = await res.text();
    return { ok: false, status: 502, error: `Pinterest boards fetch failed: ${res.status} ${text}` };
  }
  const data = await res.json();
  const boards = ((data?.items ?? []) as Array<{ id: unknown; name: unknown }>).map((b) => ({ id: String(b.id), name: String(b.name ?? "") }));
  return { ok: true, boards };
}
