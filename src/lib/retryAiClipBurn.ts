import { NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { dispatchBurnWorkflow } from "@/lib/aiClipBurn";
import { RENDER_FAILED_MESSAGE, RENDER_TIMEOUT_MS } from "@/lib/renderGate";

type Context = { teamId: string; userId: string };
type Scope = { uploadId: string; postId: string; groupId?: string | null };

// The composer offers to repair all posts for this upload. Scheduled only
// retries the selected group. A single-post retry stays on that destination.
export async function restoreRenderPosts(teamId: string, uploadId: string, scope?: Scope) {
  let update = supabaseAdmin.from("scheduled_posts")
    .update({ status: "scheduled", last_error: null })
    .eq("upload_id", uploadId)
    .eq("team_id", teamId)
    .eq("status", "failed")
    .eq("last_error", RENDER_FAILED_MESSAGE);
  if (scope) update = scope.groupId ? update.eq("group_id", scope.groupId) : update.eq("id", scope.postId);
  const { error } = await update;
  return error ? NextResponse.json({
    ok: false, error: "Couldn’t restore the posts. Check Scheduled and retry the failed posts there.",
  }, { status: 503 }) : null;
}

// The caller has authenticated the current workspace. Reuse the same upload,
// timing, edits and captions, and claim the old job before dispatching once.
export async function retryAiClipBurn(burnId: string, { teamId, userId }: Context, scope?: Scope) {
  const { data: old } = await supabaseAdmin
    .from("ai_clip_burn_jobs")
    .select("id, team_id, source_job_id, clip_index, source_clip_path, subtitle_data, subtitle_style, mode, status, created_at, updated_at")
    .eq("id", burnId)
    .eq("team_id", teamId)
    .single();
  if (!old) return NextResponse.json({ ok: false, error: "Caption job not found." }, { status: 404 });
  // A run that timed out or was cancelled never gets marked failed, so a render stuck past
  // the timeout counts as failed too.
  const lastActivity = Date.parse(old.updated_at || old.created_at || "");
  const stuck = old.status !== "done" && Number.isFinite(lastActivity) && Date.now() - lastActivity > RENDER_TIMEOUT_MS;
  if (old.status !== "failed" && !stuck) {
    return NextResponse.json({ ok: false, error: "Only failed caption jobs can be retried." }, { status: 409 });
  }

  const { data: upload } = await supabaseAdmin
    .from("uploads")
    .select("id, file_path")
    .eq("render_job_id", old.id)
    .eq("team_id", teamId)
    .single();
  if (!upload || (scope && upload.id !== scope.uploadId)) {
    return NextResponse.json({ ok: false, error: "This render changed. Refresh to see its progress." }, { status: 409 });
  }

  const { data: src } = await supabaseAdmin
    .from("uploads")
    .select("bucket")
    .eq("file_path", old.source_clip_path)
    .eq("team_id", teamId)
    .maybeSingle();
  // Existence check only: the signed URL is never dispatched (workflow inputs are public).
  const { data: signed } = await supabaseAdmin.storage
    .from(src?.bucket || "clips")
    .createSignedUrl(old.source_clip_path, 60);
  if (!signed?.signedUrl) {
    return NextResponse.json({ ok: false, error: "The source clip is no longer available." }, { status: 410 });
  }

  const burnJobId = crypto.randomUUID();
  const { error: insertErr } = await supabaseAdmin.from("ai_clip_burn_jobs").insert({
    id: burnJobId,
    team_id: teamId,
    source_job_id: old.source_job_id,
    clip_index: old.clip_index,
    source_clip_path: old.source_clip_path,
    status: "pending",
    subtitle_data: old.subtitle_data,
    subtitle_style: old.subtitle_style,
    mode: old.mode,
  });
  if (insertErr) return NextResponse.json({ ok: false, error: "Failed to create caption job." }, { status: 500 });

  const {data: claimed, error: claimError} = await supabaseAdmin
    .from("uploads")
    .update({ render_status: "rendering", render_job_id: burnJobId, render_started_at: new Date().toISOString() })
    .eq("id", upload.id)
    .eq("team_id", teamId)
    .eq("render_job_id", old.id)
    .in("render_status", ["failed", "rendering"])
    .select("id").maybeSingle();

  if (claimError || !claimed) {
    await supabaseAdmin.from("ai_clip_burn_jobs").update({
      status: "failed", error: "Could not reserve the video for retry."
    }).eq("id", burnJobId).eq("status", "pending");
    return NextResponse.json({
      ok: false,
      error: claimError ? "Couldn't start the retry. Refresh and try again." : "This video already changed. Refresh to see its progress.",
    }, {status: claimError ? 503 : 409});
  }

  try {
    // IDs only: inputs are public. The workflow reads mode and title from the new burn job row.
    await dispatchBurnWorkflow({
      burn_job_id: burnJobId,
      output_path: upload.file_path,
      team_id: teamId,
      user_id: userId,
      upload_id: upload.id,
    });
  } catch (e: any) {
    // Nothing will ever render into the slot: don't leave it (or the new job) looking in progress.
    await supabaseAdmin.from("ai_clip_burn_jobs")
      .update({ status: "failed", error: "Caption processing could not start." }).eq("id", burnJobId);
    // Keep the original retry link usable if dispatch failed.
    await supabaseAdmin.from("uploads").update({ render_status: "failed", render_job_id: old.id })
      .eq("id", upload.id).eq("render_job_id", burnJobId).eq("render_status", "rendering");
    return NextResponse.json(
      { ok: false, error: "Couldn't start the caption render. Please try again in a minute." },
      { status: 502 }
    );
  }

  const failure = await restoreRenderPosts(teamId, upload.id, scope);
  if (failure) return failure;
  return NextResponse.json({ ok: true, burnJobId, uploadId: upload.id });
}
