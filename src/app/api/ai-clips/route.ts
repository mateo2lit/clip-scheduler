import { NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { getTeamContext } from "@/lib/teamAuth";
import { reapStaleAiClipJobs } from "@/lib/aiClipJobs";

import { minutesUsedThisMonth } from "@/lib/aiClipMinutes";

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
      return NextResponse.json({ ok: false, error: "Could not load your projects. Please try again." }, { status: 500 });
    }

    // Compute credits used this month
    const creditsUsed = await minutesUsedThisMonth(supabaseAdmin, teamId);
    if (creditsUsed === null) return NextResponse.json(
      { ok: false, error: "Couldn't check your remaining minutes. Please try again." }, {status: 503}
    );

    return NextResponse.json({ ok: true, data: (data ?? []).map(row=>({
      ...row,
      result_moments_json: Array.isArray(row.result_moments_json)
        ? row.result_moments_json.map(({index,score}:{index:number;score?:number})=>({index,score})) : null
    })), creditsUsed });
  } catch (e: any) {
    return NextResponse.json(
      { ok: false, error: "Could not load your projects. Please try again." },
      { status: 500 }
    );
  }
}
