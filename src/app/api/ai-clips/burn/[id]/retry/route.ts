import { NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { getTeamContext } from "@/lib/teamAuth";
import { dispatchBurnWorkflow } from "@/lib/aiClipBurn";
import { RENDER_FAILED_MESSAGE, RENDER_TIMEOUT_MS } from "@/lib/renderGate";
import { NOT_SKIPPED_APPROVAL_FILTER, POST_COLUMNS, approvalColumnsMissing, isMissingColumn, retryForApproval, skippedApproval, type PostRow } from "@/lib/services/posts";

export const runtime = "nodejs";
export const maxDuration = 30;

/**
 * POST /api/ai-clips/burn/[id]/retry
 *
 * Re-render a failed caption burn into the SAME reserved upload, so posts already
 * scheduled against it still go out instead of failing.
 */
export async function POST(req: Request, props: { params: Promise<{ id: string }> }) {
  const params = await props.params;
  try {
    const result = await getTeamContext(req);
    if (!result.ok) return result.error;
    const { teamId, userId } = result.ctx;

    const { data: old } = await supabaseAdmin
      .from("ai_clip_burn_jobs")
      .select("id, team_id, source_job_id, clip_index, source_clip_path, subtitle_data, subtitle_style, mode, status, created_at, updated_at")
      .eq("id", params.id)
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
    if (!upload) return NextResponse.json({ ok: false, error: "Captioned video not found." }, { status: 404 });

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

    // The posts that failed only because these captions failed, read before anything changes so a
    // read error stops the retry cleanly. Without the approval columns themselves (migration not
    // run yet) every post is a website post and the retry works as before; any other missing
    // column is a 500, never a retry without the approval rule.
    const waiting = await supabaseAdmin
      .from("scheduled_posts")
      .select(POST_COLUMNS)
      .eq("upload_id", upload.id)
      .eq("team_id", teamId)
      .eq("status", "failed")
      .eq("last_error", RENDER_FAILED_MESSAGE);
    const legacy = isMissingColumn(waiting.error) && (await approvalColumnsMissing());
    if (legacy) console.error("[burn retry] approval columns missing; plain retry");
    else if (waiting.error) {
      return NextResponse.json({ ok: false, error: "Couldn't load the posts for this video. Try again in a moment." }, { status: 500 });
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

    await supabaseAdmin
      .from("uploads")
      .update({ render_status: "rendering", render_job_id: burnJobId, render_started_at: new Date().toISOString() })
      .eq("id", upload.id);

    // Posts that failed only because these captions failed get another chance: they go back to
    // "scheduled" and the worker publishes them once the new render is ready.
    const backToScheduled = supabaseAdmin
      .from("scheduled_posts")
      .update({ status: "scheduled", last_error: null })
      .eq("upload_id", upload.id)
      .eq("team_id", teamId)
      .eq("status", "failed")
      .eq("last_error", RENDER_FAILED_MESSAGE);
    await (legacy ? backToScheduled : backToScheduled.or(NOT_SKIPPED_APPROVAL_FILTER));
    // ...except API posts no person approved: those go to approval instead. No email now: the
    // captions are still rendering, so the approval page cannot show the video yet. They wait on
    // the Scheduled page ("Review and approve") like any other post waiting for approval.
    const unapproved = legacy ? [] : ((waiting.data ?? []) as unknown as PostRow[]).filter(skippedApproval);
    if (unapproved.length) {
      try {
        await retryForApproval(teamId, unapproved, { notify: false });
      } catch (e: any) {
        // They stay failed, with Retry on the Scheduled page; the render still restarts.
        console.error("[burn retry] posts not sent back for approval:", e?.message || e);
      }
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
        .update({ status: "failed", error: e?.message || "Dispatch failed" }).eq("id", burnJobId);
      await supabaseAdmin.from("uploads").update({ render_status: "failed" }).eq("id", upload.id);
      return NextResponse.json(
        { ok: false, error: "Couldn't start the caption render. Please try again in a minute." },
        { status: 502 }
      );
    }

    return NextResponse.json({ ok: true, burnJobId, uploadId: upload.id });
  } catch (e: any) {
    return NextResponse.json({ ok: false, error: e?.message || "Unknown error" }, { status: 500 });
  }
}
