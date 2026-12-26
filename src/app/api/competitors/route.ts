import { NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { getTeamContext } from "@/lib/teamAuth";
import { canLookUp, fetchPublicProfile } from "@/lib/competitorFetchers";
import { cleanHandle, daysAgo, growthOver, type CompetitorSnapshot } from "@/lib/competitorGrowth";

export const runtime = "nodejs";

// GET - list competitors with your own stats for comparison
export async function GET(req: Request) {
  try {
    const result = await getTeamContext(req);
    if (!result.ok) return result.error;

    const { teamId } = result.ctx;

    const { data: competitors } = await supabaseAdmin
      .from("competitor_profiles")
      .select("*")
      .eq("team_id", teamId)
      .order("follower_count", { ascending: false });

    // Snapshots for all competitors in one query. 40 days covers the 30-day figures with some slack.
    const now = Date.now();
    const ids = (competitors || []).map((c) => c.id);
    const { data: snapshots } = ids.length
      ? await supabaseAdmin
          .from("competitor_snapshots")
          .select("competitor_id, follower_count, post_count, snapshot_date")
          .in("competitor_id", ids)
          .gte("snapshot_date", daysAgo(40, now))
          .order("snapshot_date", { ascending: true })
      : { data: [] };

    const byCompetitor = new Map<string, CompetitorSnapshot[]>();
    for (const { competitor_id, ...s } of snapshots || []) {
      if (!byCompetitor.has(competitor_id)) byCompetitor.set(competitor_id, []);
      byCompetitor.get(competitor_id)!.push(s);
    }

    const chartFrom = daysAgo(30, now);
    const competitorData = (competitors || []).map((c) => {
      const all = byCompetitor.get(c.id) ?? [];
      return {
        ...c,
        history: all.filter((s) => s.snapshot_date >= chartFrom),
        growth7d: growthOver(c.follower_count, all, 7, now),
        growth30d: growthOver(c.follower_count, all, 30, now),
      };
    });

    // Get user's own stats per platform for side-by-side comparison
    const { data: ownAccounts } = await supabaseAdmin
      .from("platform_accounts")
      .select("id, provider, profile_name")
      .eq("team_id", teamId);

    // Aggregate own followers per platform from latest snapshots
    const { data: ownSnapshots } = await supabaseAdmin
      .from("follower_snapshots")
      .select("provider, follower_count, snapshot_date, platform_account_id")
      .eq("team_id", teamId)
      .order("snapshot_date", { ascending: false });

    const ownStatsByPlatform: Record<string, { current: number; weekAgo: number | null }> = {};
    const seenAccounts = new Set<string>();
    const weekAgoCutoff = Date.now() - 7 * 24 * 60 * 60 * 1000;

    // Latest snapshot per account
    for (const snap of ownSnapshots || []) {
      if (seenAccounts.has(snap.platform_account_id)) continue;
      seenAccounts.add(snap.platform_account_id);
      if (!ownStatsByPlatform[snap.provider]) {
        ownStatsByPlatform[snap.provider] = { current: 0, weekAgo: null };
      }
      ownStatsByPlatform[snap.provider].current += snap.follower_count;
    }

    // 7-day ago snapshot per account
    const seenForWeek = new Set<string>();
    for (const snap of ownSnapshots || []) {
      if (seenForWeek.has(snap.platform_account_id)) continue;
      if (new Date(snap.snapshot_date).getTime() > weekAgoCutoff) continue;
      seenForWeek.add(snap.platform_account_id);
      if (ownStatsByPlatform[snap.provider]) {
        ownStatsByPlatform[snap.provider].weekAgo =
          (ownStatsByPlatform[snap.provider].weekAgo || 0) + snap.follower_count;
      }
    }

    return NextResponse.json({
      ok: true,
      competitors: competitorData,
      ownStats: ownStatsByPlatform,
    });
  } catch (e: any) {
    return NextResponse.json({ ok: false, error: e?.message }, { status: 500 });
  }
}

// POST - add a competitor
export async function POST(req: Request) {
  try {
    const result = await getTeamContext(req);
    if (!result.ok) return result.error;

    const body = await req.json();
    const platform = typeof body.platform === "string" ? body.platform : "";
    const handle = typeof body.handle === "string" ? cleanHandle(platform, body.handle) : "";

    if (!platform || !handle) {
      return NextResponse.json({ ok: false, error: "Platform and handle are required" }, { status: 400 });
    }

    // Check limit (max 10 competitors)
    const { count } = await supabaseAdmin
      .from("competitor_profiles")
      .select("id", { count: "exact", head: true })
      .eq("team_id", result.ctx.teamId);

    if ((count || 0) >= 10) {
      return NextResponse.json({ ok: false, error: "Maximum 10 competitors allowed" }, { status: 400 });
    }

    if (platform === "youtube" && !canLookUp(platform)) {
      return NextResponse.json(
        { ok: false, error: "YouTube channels can't be added right now. Please try again later." },
        { status: 503 }
      );
    }

    // Fetch public profile data
    const profile = await fetchPublicProfile(platform, handle);

    // These two can be looked up, so an empty answer means there is nothing to track.
    if (!profile && (platform === "youtube" || platform === "bluesky")) {
      return NextResponse.json(
        { ok: false, error: "We couldn't find that account. Check the handle and try again." },
        { status: 404 }
      );
    }

    const { data: created, error: createErr } = await supabaseAdmin
      .from("competitor_profiles")
      .upsert(
        {
          team_id: result.ctx.teamId,
          platform,
          handle,
          display_name: profile?.display_name || handle,
          avatar_url: profile?.avatar_url || null,
          follower_count: profile?.follower_count || 0,
          following_count: profile?.following_count || 0,
          post_count: profile?.post_count || 0,
          last_fetched_at: profile ? new Date().toISOString() : null,
        },
        { onConflict: "team_id,platform,handle" }
      )
      .select()
      .single();

    if (createErr) throw createErr;

    // Create initial snapshot
    if (profile) {
      await supabaseAdmin.from("competitor_snapshots").upsert(
        {
          competitor_id: created.id,
          follower_count: profile.follower_count,
          post_count: profile.post_count,
          snapshot_date: new Date().toISOString().split("T")[0],
        },
        { onConflict: "competitor_id,snapshot_date" }
      );
    }

    return NextResponse.json({ ok: true, competitor: created });
  } catch (e: any) {
    return NextResponse.json({ ok: false, error: e?.message }, { status: 500 });
  }
}

// DELETE - remove a competitor
export async function DELETE(req: Request) {
  try {
    const result = await getTeamContext(req);
    if (!result.ok) return result.error;

    const url = new URL(req.url);
    const id = url.searchParams.get("id");

    if (!id) {
      return NextResponse.json({ ok: false, error: "Missing competitor ID" }, { status: 400 });
    }

    await supabaseAdmin
      .from("competitor_profiles")
      .delete()
      .eq("id", id)
      .eq("team_id", result.ctx.teamId);

    return NextResponse.json({ ok: true });
  } catch (e: any) {
    return NextResponse.json({ ok: false, error: e?.message }, { status: 500 });
  }
}
