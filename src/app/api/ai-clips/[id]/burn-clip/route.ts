import { NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { getTeamContext } from "@/lib/teamAuth";
import { BURN_MODES, dispatchBurnWorkflow } from "@/lib/aiClipBurn";
import {
  ACTIVE_JOB_LIMIT_MESSAGE, VIDEO_REMOVED_MESSAGE, atActiveJobLimit, closeJobOverLimit, closeJobWithoutVideo,
} from "@/lib/activeJobs";

export const runtime = "nodejs";
export const maxDuration = 30;

export async function POST(req: Request, props: { params: Promise<{ id: string }> }) {
  const params = await props.params;
  try {
    const result = await getTeamContext(req);
    if (!result.ok) return result.error;
    const { teamId, userId } = result.ctx;

    // Check active plan
    const { data: team } = await supabaseAdmin
      .from("teams")
      .select("plan, plan_status")
      .eq("id", teamId)
      .single();

    if (!team || team.plan !== "team" || (team.plan_status !== "active" && team.plan_status !== "trialing")) {
      return NextResponse.json(
        { ok: false, error: "An active plan or trial is required." },
        { status: 403 }
      );
    }

    const { data: job } = await supabaseAdmin
      .from("ai_clip_jobs")
      .select("id, team_id, status, result_upload_ids, result_subtitles")
      .eq("id", params.id)
      .eq("team_id", teamId)
      .single();

    if (!job) {
      return NextResponse.json({ ok: false, error: "Job not found." }, { status: 404 });
    }
    if (job.status !== "done" && job.status !== "cutting") {
      return NextResponse.json(
        { ok: false, error: "Job not complete yet." },
        { status: 409 }
      );
    }

    const body = await req.json().catch(() => ({}));
    const clip_index = Number(body.clip_index ?? 0);
    const subtitle_style = body.subtitle_style ?? {};
    const requestedMode = (body.mode as string) || "landscape";
    if (!BURN_MODES.includes(requestedMode as (typeof BURN_MODES)[number])) {
      return NextResponse.json(
        { ok: false, error: `Unsupported output format: ${requestedMode}` },
        { status: 400 }
      );
    }
    const mode = requestedMode;

    const uploadIds: string[] = job.result_upload_ids ?? [];
    if (!Number.isInteger(clip_index) || clip_index < 0 || clip_index >= uploadIds.length) {
      return NextResponse.json({ ok: false, error: "Invalid clip index." }, { status: 400 });
    }

    if (body.source_upload_id !== undefined && body.source_upload_id !== uploadIds[clip_index]) {
      return NextResponse.json({ok:false,error:"This clip changed. Refresh the project before rendering."},{status:409});
    }

    const subtitles: any[] = job.result_subtitles ?? [];
    let clipSubtitles = subtitles[clip_index] ?? [];
    const edit = subtitle_style?.edit;
    if (edit) {
      if (!Number.isFinite(edit.start) || !Number.isFinite(edit.end) || edit.start < 0 ||
          edit.end-edit.start < 0.25 || edit.end > 3600 || !Array.isArray(edit.words) ||
          edit.words.length !== clipSubtitles.length) {
        return NextResponse.json({ok:false,error:"Check the clip times and words."},{status:400});
      }
      clipSubtitles = clipSubtitles.map((w:any,i:number)=>({
        start:Math.max(0,w.start-edit.start), end:Math.min(edit.end,w.end)-edit.start,
        word:String(edit.words[i]?.word ?? w.word).trim().slice(0,100)
      })).filter((w:any)=>w.end > w.start && w.word);
      subtitle_style.edit = {start:edit.start,end:edit.end};
    }

    // Look up the source clip's storage path from the uploads row
    const uploadId = uploadIds[clip_index];
    const { data: upload } = await supabaseAdmin
      .from("uploads")
      .select("file_path, bucket")
      .eq("id", uploadId)
      .eq("team_id", teamId)
      .single();

    if (!upload) {
      return NextResponse.json({ ok: false, error: "Clip upload not found." }, { status: 404 });
    }

    // Signing fails when the file is gone, so this doubles as an existence check. The URL itself is
    // never sent anywhere: workflow inputs are public (public repo) and the runner reads the file
    // with the service-role key.
    const { data: signedData, error: signErr } = await supabaseAdmin.storage
      .from(upload.bucket)
      .createSignedUrl(upload.file_path, 60);

    if (signErr || !signedData?.signedUrl) {
      return NextResponse.json({ ok: false, error: "Failed to generate signed URL for source clip." }, { status: 500 });
    }

    if (await atActiveJobLimit(supabaseAdmin, "ai_clip_burn_jobs", teamId)) {
      return NextResponse.json(
        { ok: false, error: ACTIVE_JOB_LIMIT_MESSAGE.ai_clip_burn_jobs },
        { status: 429 }
      );
    }

    const burnJobId = crypto.randomUUID();
    const burnedPath = `${teamId}/ai_burned_${burnJobId}.mp4`;

    // Create burn job row — store subtitle_data, subtitle_style, and mode in DB
    const { error: insertErr } = await supabaseAdmin.from("ai_clip_burn_jobs").insert({
      id: burnJobId,
      team_id: teamId,
      source_job_id: params.id,
      clip_index,
      source_clip_path: upload.file_path,
      status: "pending",
      subtitle_data: clipSubtitles,
      subtitle_style: subtitle_style,
      mode: mode,
    });

    if (insertErr) {
      return NextResponse.json({ ok: false, error: "Failed to create burn job." }, { status: 500 });
    }

    if (await closeJobOverLimit(supabaseAdmin, "ai_clip_burn_jobs", teamId, burnJobId)) {
      return NextResponse.json({ ok: false, error: ACTIVE_JOB_LIMIT_MESSAGE.ai_clip_burn_jobs }, { status: 429 });
    }

    if (await closeJobWithoutVideo(supabaseAdmin, "ai_clip_burn_jobs", teamId, burnJobId, uploadId)) {
      return NextResponse.json({ ok: false, error: VIDEO_REMOVED_MESSAGE, code: "file_removed" }, { status: 410 });
    }

    // Reserve the captioned upload now, so the user can schedule it while it renders.
    // The workflow fills in file_size and clears render_status when the file is ready.
    const reservedUploadId = crypto.randomUUID();
    const { error: reserveErr } = await supabaseAdmin.from("uploads").insert({
      id: reservedUploadId,
      user_id: userId,
      team_id: teamId,
      bucket: "clips",
      file_path: burnedPath,
      file_size: null,
      storage_deleted: false,
      render_status: "rendering",
      render_job_id: burnJobId,
      render_started_at: new Date().toISOString(),
    });
    if (reserveErr) {
      await supabaseAdmin.from("ai_clip_burn_jobs").update({ status: "failed", error: "Upload not reserved" }).eq("id", burnJobId);
      return NextResponse.json({ ok: false, error: "Failed to reserve the captioned video." }, { status: 500 });
    }

    // Dispatch burn workflow with IDs only: inputs are public. The runner reads the source path,
    // mode and clip title from the burn job row.
    try {
      await dispatchBurnWorkflow({
        burn_job_id: burnJobId,
        output_path: burnedPath,
        team_id: teamId,
        user_id: userId,
        upload_id: reservedUploadId,
      });
    } catch (e: any) {
      // Nothing will ever render into the slot: don't leave it (or the job) looking in progress.
      console.error("[burn-clip] could not start the render:", e?.message);
      await supabaseAdmin.from("ai_clip_burn_jobs")
        .update({ status: "failed", error: e?.message || "Dispatch failed" }).eq("id", burnJobId);
      await supabaseAdmin.from("uploads").update({ render_status: "failed" }).eq("id", reservedUploadId);
      return NextResponse.json(
        { ok: false, error: "Couldn't start the caption render. Please try again in a minute." },
        { status: 502 }
      );
    }

    return NextResponse.json({ ok: true, burnJobId, uploadId: reservedUploadId });
  } catch (e: any) {
    return NextResponse.json(
      { ok: false, error: e?.message || "Unknown error" },
      { status: 500 }
    );
  }
}
