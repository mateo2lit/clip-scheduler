import { NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { getTeamContext } from "@/lib/teamAuth";
import { reapStaleAiClipJobs } from "@/lib/aiClipJobs";

export const runtime = "nodejs";

export async function GET(req: Request, { params }: { params: { id: string } }) {
  try {
    const result = await getTeamContext(req);
    if (!result.ok) return result.error;
    const { teamId } = result.ctx;

    // An open page follows its job through this route until it's done or failed, so a job that
    // died has to be closed here too, not only when the list is loaded.
    await reapStaleAiClipJobs(teamId);

    const { data, error } = await supabaseAdmin
      .from("ai_clip_jobs")
      .select(
        // processing_path and result_moments_json are what the detail page needs to
        // render the large-video branch and the per-clip virality scores — without
        // them the large path renders an empty grid.
        "id, user_id, team_id, clip_count, source_duration_minutes, status, clips_generated, result_upload_ids, result_titles, result_subtitles, result_moments_json, processing_path, error, created_at, updated_at, source_url, genre, clip_length, auto_hook, moment_prompt"
      )
      .eq("id", params.id)
      .eq("team_id", teamId)
      .single();

    if (error || !data) {
      return NextResponse.json({ ok: false, error: "Job not found." }, { status: 404 });
    }

    return NextResponse.json({ ok: true, job: { ...data, user_id: undefined, canCancel: data.user_id === result.ctx.userId } });
  } catch (e: any) {
    return NextResponse.json(
      { ok: false, error: e?.message || "Unknown error" },
      { status: 500 }
    );
  }
}
