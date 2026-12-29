import { NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { getTeamContext } from "@/lib/teamAuth";
import { signChunkUploadToken } from "@/lib/aiClipsTokens";
import { audioCheckpoint } from "@/lib/aiClips/chunkPlan";
import { isStaleActiveJob } from "@/lib/aiClipJobStaleness";

export const runtime = "nodejs";

/** Reconnect a browser to its own unfinished audio upload without creating a second project. */
export async function POST(req: Request, props: { params: Promise<{ id: string }> }) {
  const params = await props.params;
  const unavailable = () => NextResponse.json({ ok: false, error: "Couldn't check your upload. Try again." }, { status: 503 });
  const closed = () => NextResponse.json({ ok: false, error: "This upload is no longer active. Refresh the project." }, { status: 409 });
  try {
    const result = await getTeamContext(req);
    if (!result.ok) return result.error;
    const { teamId, userId } = result.ctx;
    const { data: job, error } = await supabaseAdmin.from("ai_clip_jobs")
      .select("id, processing_path, status, source_duration_minutes, updated_at, created_at")
      .eq("id", params.id).eq("team_id", teamId).eq("user_id", userId).maybeSingle();
    if (error) return unavailable();
    if (!job) return NextResponse.json({ ok: false, error: "Project not found." }, { status: 404 });
    if (job.processing_path !== "large" || !["pending", "uploading"].includes(job.status) ||
        isStaleActiveJob(job, new Date())) return closed();
    const { data: team, error: teamError } = await supabaseAdmin.from("teams")
      .select("plan, plan_status").eq("id", teamId).single();
    if (teamError) return unavailable();
    if (team?.plan !== "team" || !["active", "trialing"].includes(team.plan_status)) {
      return NextResponse.json({ ok: false, error: "AI Clips needs an active Team plan." }, { status: 403 });
    }
    const { data: chunks, error: readError } = await supabaseAdmin.from("ai_clip_audio_chunks")
      .select("chunk_index, start_sec, end_sec, status").eq("job_id", job.id);
    if (readError || !chunks) return unavailable();
    const checkpoint = audioCheckpoint(chunks);
    if (!checkpoint || chunks.some(chunk => chunk.status !== "uploaded")) {
      return NextResponse.json({ ok: false, error: "The audio has a gap. Cancel this project and start again." }, { status: 409 });
    }
    const token = signChunkUploadToken(job.id, userId);
    const { data: active, error: updateError } = await supabaseAdmin.from("ai_clip_jobs")
      .update({ updated_at: new Date().toISOString(), ...(checkpoint.count ? { status: "uploading" } : {}) })
      .eq("id", job.id).eq("team_id", teamId).eq("user_id", userId).eq("status", job.status)
      .select("id").maybeSingle();
    if (updateError) return unavailable();
    if (!active) return closed();
    return NextResponse.json({ ok: true, checkpoint, chunkUploadToken: token, minutes: Number(job.source_duration_minutes) },
      { headers: { "Cache-Control": "no-store" } });
  } catch { return unavailable(); }
}
