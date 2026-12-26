import { NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { getTeamContext } from "@/lib/teamAuth";
import { followerNotes, followerSeries, type FollowerSnapshot } from "@/lib/followerSeries";

export const runtime = "nodejs";

export async function GET(req: Request) {
  try {
    const result = await getTeamContext(req);
    if (!result.ok) return result.error;

    const { teamId } = result.ctx;

    const url = new URL(req.url);
    const range = (url.searchParams.get("range") || "1m").toLowerCase();

    const rangeMs: Record<string, number> = {
      "24h": 1 * 24 * 60 * 60 * 1000,
      "1w": 7 * 24 * 60 * 60 * 1000,
      "1m": 30 * 24 * 60 * 60 * 1000,
      "1y": 365 * 24 * 60 * 60 * 1000,
    };

    const windowMs = rangeMs[range] ?? rangeMs["1m"];
    const sinceDate = new Date(Date.now() - windowMs).toISOString().split("T")[0];

    // A week before the window gives each account a starting count for days it has no snapshot.
    const readFrom = new Date(Date.now() - windowMs - 7 * 24 * 60 * 60 * 1000).toISOString().split("T")[0];

    // The database returns at most 1,000 rows at a time, so read page by page, newest first.
    const PAGE = 1000;
    const snapshots: FollowerSnapshot[] = [];
    for (let page = 0; page < 20; page++) {
      const { data, error } = await supabaseAdmin
        .from("follower_snapshots")
        .select("platform_account_id, provider, follower_count, snapshot_date")
        .eq("team_id", teamId)
        .gte("snapshot_date", readFrom)
        .order("snapshot_date", { ascending: false })
        .order("platform_account_id", { ascending: true })
        .range(page * PAGE, (page + 1) * PAGE - 1);

      if (error) {
        return NextResponse.json({ ok: false, error: error.message }, { status: 500 });
      }
      snapshots.push(...(data ?? []));
      if ((data ?? []).length < PAGE) break;
    }

    // Only for the notes, so a failed lookup doesn't hold back the numbers.
    const { data: accounts } = await supabaseAdmin
      .from("platform_accounts")
      .select("id, provider")
      .eq("team_id", teamId);

    const { chartData, latestTotals } = followerSeries(snapshots, sinceDate);

    return NextResponse.json({
      ok: true,
      chartData,
      latestTotals,
      totalFollowers: Object.values(latestTotals).reduce((s, v) => s + v, 0),
      notes: followerNotes(accounts ?? [], snapshots),
    });
  } catch (e: any) {
    return NextResponse.json({ ok: false, error: e?.message || "Unknown error" }, { status: 500 });
  }
}
