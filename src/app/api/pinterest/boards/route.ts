import { NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { getTeamContext } from "@/lib/teamAuth";
import { findPinterestAccount, pinterestReadProblem, readPinterestList } from "@/lib/pinterestBoards";

export const runtime = "nodejs";

/**
 * Boards of one connected Pinterest account (?accountId=), or of the first connected one without it.
 * `account_id` says whose boards these are; `truncated` that there are more than were read.
 */
export async function GET(req: Request) {
  try {
    const result = await getTeamContext(req);
    if (!result.ok) return result.error;

    const accountId = new URL(req.url).searchParams.get("accountId");
    const account = await findPinterestAccount(supabaseAdmin, result.ctx.teamId, accountId);
    if (!account) {
      return NextResponse.json({ ok: false, error: "Pinterest not connected", code: "not_connected" }, { status: 404 });
    }

    try {
      const { items, truncated } = await readPinterestList("boards", account.access_token);
      return NextResponse.json({ ok: true, boards: items, account_id: account.id, truncated });
    } catch (e: any) {
      console.error("[pinterest/boards] Could not read boards:", e?.message);
      return NextResponse.json({ ok: false, ...pinterestReadProblem(e, "boards") }, { status: 502 });
    }
  } catch (e: any) {
    return NextResponse.json({ ok: false, error: e?.message }, { status: 500 });
  }
}
