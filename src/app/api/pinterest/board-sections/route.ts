import { NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { getTeamContext } from "@/lib/teamAuth";
import { findPinterestAccount, pinterestReadProblem, readPinterestList } from "@/lib/pinterestBoards";

export const runtime = "nodejs";

/**
 * Sections of one of the team's Pinterest boards, for the optional "Board section" picker.
 * ?accountId= is the account the board belongs to; without it, the same account the board list uses.
 */
export async function GET(req: Request) {
  try {
    const result = await getTeamContext(req);
    if (!result.ok) return result.error;

    const params = new URL(req.url).searchParams;
    const boardId = params.get("boardId") ?? "";
    if (!/^\d+$/.test(boardId)) {
      return NextResponse.json({ ok: false, error: "Invalid boardId" }, { status: 400 });
    }

    const account = await findPinterestAccount(supabaseAdmin, result.ctx.teamId, params.get("accountId"));
    if (!account) {
      return NextResponse.json({ ok: false, error: "Pinterest not connected", code: "not_connected" }, { status: 404 });
    }

    try {
      const { items, truncated } = await readPinterestList(`boards/${boardId}/sections`, account.access_token);
      return NextResponse.json({ ok: true, sections: items, account_id: account.id, truncated });
    } catch (e: any) {
      console.error("[pinterest/board-sections] Could not read sections:", e?.message);
      return NextResponse.json({ ok: false, ...pinterestReadProblem(e, "board sections") }, { status: 502 });
    }
  } catch (e: any) {
    return NextResponse.json({ ok: false, error: e?.message }, { status: 500 });
  }
}
