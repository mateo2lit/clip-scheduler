import { NextResponse } from "next/server";
import { fetchPinterestBoards } from "@/lib/pinterestBoards";
import { getTeamContext } from "@/lib/teamAuth";

export const runtime = "nodejs";

// ?accountId=<id> lists the boards of that Pinterest account, which must be the signed-in user's own
// (the approval page); without it, the team's first Pinterest account (the composer).
export async function GET(req: Request) {
  try {
    const result = await getTeamContext(req);
    if (!result.ok) return result.error;
    const { teamId, userId } = result.ctx;
    const accountId = new URL(req.url).searchParams.get("accountId");

    const boards = await fetchPinterestBoards({ teamId, accountId, userId });
    if (!boards.ok) return NextResponse.json({ ok: false, error: boards.error }, { status: boards.status });
    return NextResponse.json({ ok: true, boards: boards.boards });
  } catch (e: any) {
    return NextResponse.json({ ok: false, error: e?.message }, { status: 500 });
  }
}
