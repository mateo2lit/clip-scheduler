import { NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { getTeamContext } from "@/lib/teamAuth";
import { reapStaleAiClipJobs } from "@/lib/aiClipJobs";

export const runtime = "nodejs";

export async function GET(req: Request) {
  try {
    const result = await getTeamContext(req);
    if (!result.ok) return result.error;
    const { teamId } = result.ctx;

    // The page treats any non-terminal job as the active one and renders a
    // progress card for it. Closing abandoned jobs before the read stops a dead
    // row from showing a bar that will never move.
    await reapStaleAiClipJobs(teamId);

    const { data, error } = await supabaseAdmin
      .from("ai_clip_jobs")
      .select(
        "id, team_id, clip_count, source_duration_minutes, status, processing_path, clips_generated, result_upload_ids, result_titles, result_moments_json, error, created_at, updated_at"
      )
      .eq("team_id", teamId)
      .order("created_at", { ascending: false })
      .limit(20);

    if (error) {
      return NextResponse.json({ ok: false, error: error.message }, { status: 500 });
    }

    // Compute credits used this month
    const startOfMonth = new Date();
    startOfMonth.setDate(1);
    startOfMonth.setHours(0, 0, 0, 0);

    // Its own query: the list above stops at the latest 20 jobs, and the monthly limit counts them all
    const { data: usageRows } = await supabaseAdmin
      .from("ai_clip_jobs")
      .select("source_duration_minutes")
      .eq("team_id", teamId)
      .neq("status", "failed")
      .gte("created_at", startOfMonth.toISOString());

    const creditsUsed = (usageRows ?? []).reduce((sum, j) => sum + (j.source_duration_minutes ?? 0), 0);

    return NextResponse.json({ ok: true, data: (data ?? []).map(row=>({
      ...row,
      result_moments_json: Array.isArray(row.result_moments_json)
        ? row.result_moments_json.map(({index,score}:{index:number;score?:number})=>({index,score})) : null
    })), creditsUsed });
  } catch (e: any) {
    return NextResponse.json(
      { ok: false, error: e?.message || "Unknown error" },
      { status: 500 }
    );
  }
}
