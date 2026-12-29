import { NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { getTeamContext } from "@/lib/teamAuth";
import { ACCOUNT_REMOVED_MESSAGE, checkCantPostTwice, platformName, retryMode, retryNeedsConfirm } from "@/lib/postingRules";
import { retryForApproval, skippedApproval, type PostRow } from "@/lib/services/posts";
import { RENDER_FAILED_MESSAGE, renderGate } from "@/lib/renderGate";
import { restoreRenderPosts, retryAiClipBurn } from "@/lib/retryAiClipBurn";
import { freePostRefusal } from "@/lib/freePosts";

export const runtime = "nodejs";
export const maxDuration = 30;

const conflict = (error: string, code: string) => NextResponse.json({ ok: false, error, code }, { status: 409 });

/**
 * PATCH /api/scheduled-posts/[id]/retry
 *
 * Sends a failed post again. When the platform already holds the upload (it was still processing,
 * or we lost touch with it), the post goes back to "processing" and the video isn't uploaded again;
 * the answer then has `rechecking: true`. An API post that no person approved goes to approval
 * instead; the answer then has `status: "pending_approval"`.
 * A post that may already be live could go out twice, so it is only retried when the body says
 * `{ "confirm": true }`; without that the answer is 409 with code "needs_confirm".
 */
export async function PATCH(req: Request, props: { params: Promise<{ id: string }> }) {
  const params = await props.params;
  try {
    const result = await getTeamContext(req);
    if (!result.ok) return result.error;
    const { teamId } = result.ctx;

    const { id } = params;
    if (!id) return NextResponse.json({ ok: false, error: "Missing post id" }, { status: 400 });

    // Every column: the approval columns may not be in this database yet, and naming a missing one
    // fails the whole read. Without them every post reads as a website post (skippedApproval).
    const { data: post, error: readError } = await supabaseAdmin
      .from("scheduled_posts")
      .select("*")
      .eq("id", id)
      .maybeSingle();
    // 22P02: the id is not a uuid, so there is no such post.
    if (readError && readError.code !== "22P02") {
      return NextResponse.json({ ok: false, error: "Couldn't load the post. Try again in a moment." }, { status: 500 });
    }

    if (!post) return NextResponse.json({ ok: false, error: "Not found" }, { status: 404 });
    if (post.team_id !== teamId) return NextResponse.json({ ok: false, error: "Forbidden" }, { status: 403 });
    const body = await req.json().catch(() => null);
    const renderOnly = body?.retry_render !== undefined;
    const renderFailure = post.status === "failed" && post.last_error === RENDER_FAILED_MESSAGE;
    if (renderOnly && (!post.upload_id || body.retry_render !== post.upload_id ||
        (!renderFailure && post.status !== "scheduled"))) {
      return conflict("This post changed. Refresh Scheduled before retrying.", "post_changed");
    }
    if (!renderOnly && post.status !== "failed") return conflict("Only failed posts can be retried", "not_failed");

    // The account this post was for must still be there; another one never stands in for it.
    if (!post.platform_account_id) return conflict(ACCOUNT_REMOVED_MESSAGE, "account_removed");
    const { data: account, error: accountError } = await supabaseAdmin
      .from("platform_accounts")
      .select("id")
      .eq("id", post.platform_account_id)
      .eq("team_id", teamId)
      .maybeSingle();
    if (accountError) return NextResponse.json({ ok: false, error: "Something went wrong. Please try again." }, { status: 500 });
    if (!account) return conflict(ACCOUNT_REMOVED_MESSAGE, "account_removed");

    // A failed render never reached the platform. Repair it once for this
    // upload before requeuing only the destinations that failed for this reason.
    if (renderOnly || renderFailure) {
      if (!post.upload_id) return conflict("This video is no longer available.", "file_removed");
      const { data: upload, error } = await supabaseAdmin.from("uploads").select("*")
        .eq("id", post.upload_id).eq("team_id", teamId).maybeSingle();
      if (error) return NextResponse.json({ ok: false, error: "Couldn’t check this video. Try again." }, { status: 503 });
      if (!upload || upload.storage_deleted) {
        return NextResponse.json({ ok: false, error: "This video is no longer available." }, { status: 410 });
      }
      const scope = { uploadId: post.upload_id, postId: id, groupId: renderOnly ? post.group_id : null };
      if (renderGate(upload) === "fail") {
        if (!upload.render_job_id) return conflict("Can’t find this render. Open the clip in AI Clips.", "render_missing");
        return await retryAiClipBurn(upload.render_job_id, result.ctx, scope);
      }
      // A sibling or an earlier attempt may already have repaired the upload.
      // Don't dispatch another render or change the original scheduled time.
      const failure = await restoreRenderPosts(teamId, post.upload_id, scope);
      return failure ?? NextResponse.json({ ok: true });
    }
    if (retryNeedsConfirm(post) && body?.confirm !== true) {
      return conflict(
        `This post may already be on ${platformName(post.provider)}. Check there first: retrying could post it twice.`,
        "needs_confirm"
      );
    }

    const recheck = retryMode(post) === "recheck";
    // An API post that went out without a person approving it waits for approval this time. Not when
    // YouTube, TikTok or Instagram already holds the video: it may be live, approving it would send
    // it again, and all that is left is to ask the platform.
    const toApproval = skippedApproval(post) && !(recheck && checkCantPostTwice(post.provider));

    if ((!recheck || toApproval) && post.post_type !== "text" && post.upload_id) {
      const { data: upload } = await supabaseAdmin
        .from("uploads")
        .select("storage_deleted")
        .eq("id", post.upload_id)
        .maybeSingle();
      if (upload?.storage_deleted === true) {
        return NextResponse.json(
          { ok: false, error: "This video was removed from storage. Upload it again to repost it.", code: "file_removed" },
          { status: 410 }
        );
      }
    }

    if (toApproval) {
      const moved = await retryForApproval(teamId, [post as PostRow]);
      if (moved.length === 0) return conflict("This post is already being retried.", "not_failed");
      return NextResponse.json({ ok: true, status: "pending_approval" });
    }

    const { data: updated, error } = await supabaseAdmin
      .from("scheduled_posts")
      .update(
        recheck
          ? { status: "ig_processing", last_error: null, ig_container_created_at: new Date().toISOString() }
          : { status: "scheduled", last_error: null }
      )
      .eq("id", id)
      .eq("status", "failed")
      .select("id");

    if (error) {
      const refusal = freePostRefusal(error.message);
      if (refusal) return NextResponse.json({ ok: false, error: refusal.error }, { status: refusal.status });
      return NextResponse.json({ ok: false, error: error.message }, { status: 500 });
    }
    if (!updated || updated.length === 0) return conflict("This post is already being retried.", "not_failed");

    return NextResponse.json(recheck ? { ok: true, rechecking: true } : { ok: true });
  } catch (e: any) {
    return NextResponse.json({ ok: false, error: e?.message || "Unknown error" }, { status: 500 });
  }
}
