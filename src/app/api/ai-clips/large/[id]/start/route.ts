// src/app/api/ai-clips/large/[id]/start/route.ts
import { NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { getTeamContext } from "@/lib/teamAuth";
import { audioCheckpoint } from "@/lib/aiClips/chunkPlan";
import { MONTHLY_MINUTES, TOLERANCE_MINUTES, minutesUsedThisMonth, tooLongMessage } from "@/lib/aiClipMinutes";

export const runtime = "nodejs";
export const maxDuration = 30;

const GITHUB_API = "https://api.github.com";
const TRANSCRIBE_WORKFLOW_FILENAME = "ai-clips-transcribe-chunk.yml";

export async function POST(req: Request, props: { params: Promise<{ id: string }> }) {
  const params = await props.params;
  try {
    const result = await getTeamContext(req);
    if (!result.ok) return result.error;
    const { userId, teamId } = result.ctx;

    const jobId = params.id;
    if (!jobId) return NextResponse.json({ ok: false, error: "missing job id" }, { status: 400 });

    const { data: job } = await supabaseAdmin
      .from("ai_clip_jobs")
      .select("id, user_id, team_id, processing_path, status, source_duration_minutes")
      .eq("id", jobId)
      .single();

    if (!job || job.user_id !== userId || job.team_id !== teamId) {
      return NextResponse.json({ ok: false, error: "job not found" }, { status: 404 });
    }
    if (job.processing_path !== "large") {
      return NextResponse.json({ ok: false, error: "wrong processing path" }, { status: 400 });
    }
    if (job.status !== "uploading") {
      return NextResponse.json({ ok: false, error: `job not in uploading state (status=${job.status})` }, { status: 409 });
    }

    // Count actual chunks present
    const { data: chunks, error: readError } = await supabaseAdmin
      .from("ai_clip_audio_chunks")
      .select("chunk_index, start_sec, end_sec")
      .eq("job_id", jobId);

    if (readError) return NextResponse.json({ ok: false, error: "Couldn't check your audio." }, { status: 503 });
    if (!chunks || chunks.length === 0) {
      return NextResponse.json({ ok: false, error: "no chunks uploaded" }, { status: 400 });
    }

    // Older clients omit the count. New ones can also detect a missing final chunk.
    const expected = (await req.json().catch(() => null))?.chunksTotal;
    const checkpoint = audioCheckpoint(chunks);
    if (!checkpoint || (expected != null && checkpoint.count !== expected)) {
      return NextResponse.json({ ok: false, error: "The audio is incomplete. Pick the same recording to resume." }, { status: 409 });
    }
    const chunksTotal = checkpoint.count;

    // The length was stated before the audio was read. Audio that turns out longer is checked against
    // the month's allowance again, before any transcription, and counted at its own length.
    const declaredMinutes = Number(job.source_duration_minutes) || 0;
    const audioMinutes = checkpoint.endSec / 60;
    const isLonger = audioMinutes > declaredMinutes + TOLERANCE_MINUTES;
    if (isLonger) {
      const used = await minutesUsedThisMonth(supabaseAdmin, teamId, jobId);
      if (used === null) return NextResponse.json({ ok: false, error: "Couldn't check your remaining minutes." }, { status: 503 });
      const left = MONTHLY_MINUTES - used;
      if (audioMinutes > left + TOLERANCE_MINUTES) {
        const message = tooLongMessage(audioMinutes, left);
        await supabaseAdmin
          .from("ai_clip_jobs")
          .update({ status: "failed", error: message, updated_at: new Date().toISOString() })
          .eq("id", jobId).eq("status","uploading");
        return NextResponse.json({ ok: false, error: message }, { status: 429 });
      }
    }

    // Commit job: set total + transcribing
    const {data: claimed} = await supabaseAdmin
      .from("ai_clip_jobs")
      .update({
        audio_chunks_total: chunksTotal,
        ...(isLonger ? { source_duration_minutes: Math.round(audioMinutes * 10) / 10 } : {}),
        status: "transcribing",
        updated_at: new Date().toISOString(),
      })
      .eq("id", jobId).eq("status", "uploading").select("id").maybeSingle();
    if (!claimed) return NextResponse.json({ok:false,error:"Project already started or closed."},{status:409});

    if (process.env.AI_CLIPS_RUNNER) {
      try {
        await (await import("@/lib/dispatchClipWorker")).dispatchClipWorker("large",jobId);
        return NextResponse.json({ok:true,chunksTotal});
      } catch {
        await supabaseAdmin.from("ai_clip_jobs").update({status:"failed",error:"Cannot start processing."})
          .eq("id",jobId).eq("status","transcribing");
        return NextResponse.json({ok:false,error:"Cannot start processing."},{status:502});
      }
    }

    // Dispatch matrix workflow
    const ghPat = process.env.GITHUB_PAT;
    const ghRepo = process.env.GITHUB_REPO;  // e.g. "mateo2lit/clip-scheduler"
    if (!ghPat || !ghRepo) {
      await supabaseAdmin.from("ai_clip_jobs").update({status:"failed",error:"Could not start."}).eq("id",jobId).eq("status","transcribing");
      return NextResponse.json({ ok: false, error: "Processing unavailable" }, { status: 500 });
    }

    const dispatchRes = await fetch(
      `${GITHUB_API}/repos/${ghRepo}/actions/workflows/${TRANSCRIBE_WORKFLOW_FILENAME}/dispatches`,
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${ghPat}`,
          Accept: "application/vnd.github+json",
          "X-GitHub-Api-Version": "2022-11-28",
        },
        body: JSON.stringify({
          ref: "main",
          inputs: {
            job_id: jobId,
            chunks_total: String(chunksTotal),
          },
        }),
      }
    ).catch(() => null);

    if (!dispatchRes?.ok) {
      // Roll back to uploading so user can retry
      await supabaseAdmin
        .from("ai_clip_jobs")
        .update({ status: "uploading", updated_at: new Date().toISOString() })
        .eq("id", jobId).eq("status","transcribing");
      return NextResponse.json(
        { ok: false, error: "Could not start. Try again." },
        { status: 500 }
      );
    }

    return NextResponse.json({ ok: true, chunksTotal });
  } catch (e: any) {
    return NextResponse.json({ ok: false, error: e?.message || "Unknown error" }, { status: 500 });
  }
}
