import { NextResponse } from "next/server";
import { getTeamContext } from "@/lib/teamAuth";
import { fetchTikTokCreatorInfo } from "@/lib/tiktokCreatorInfo";

export async function GET(req: Request) {
  const auth = await getTeamContext(req);
  if (!auth.ok) return auth.error;

  const { teamId } = auth.ctx;
  const { searchParams } = new URL(req.url);
  const accountId = searchParams.get("accountId");

  // Looks up the team's TikTok account: the one named by accountId (still team-scoped for safety),
  // or the first one when none is named.
  const result = await fetchTikTokCreatorInfo({ teamId, accountId });
  if (!result.ok) return NextResponse.json({ ok: false, error: result.error }, { status: result.status });

  return NextResponse.json({ ok: true, account_id: result.accountId, creator_info: result.info });
}
