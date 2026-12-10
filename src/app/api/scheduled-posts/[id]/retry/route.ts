import { NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { getTeamContext } from "@/lib/teamAuth";
import { POST_COLUMNS, retryForApproval, skippedApproval, type PostRow } from "@/lib/services/posts";

export const runtime = "nodejs";

export async function PATCH(req: Request, { params }: { params: { id: string } }) {
  try {
    const result = await getTeamContext(req);
    if (!result.ok) return result.error;
    const { teamId } = result.ctx;

    const { id } = params;
    if (!id) return NextResponse.json({ ok: false, error: "Missing post id" }, { status: 400 });

    const { data: post } = await supabaseAdmin
      .from("scheduled_posts")
      .select(POST_COLUMNS)
      .eq("id", id)
      .maybeSingle<PostRow>();

    if (!post) return NextResponse.json({ ok: false, error: "Not found" }, { status: 404 });
    if (post.team_id !== teamId) return NextResponse.json({ ok: false, error: "Forbidden" }, { status: 403 });
    const notFailed = () => NextResponse.json({ ok: false, error: "Only failed posts can be retried" }, { status: 409 });
    if (post.status !== "failed") return notFailed();

    // An API post that went out without a person approving it waits for approval this time.
    if (skippedApproval(post)) {
      const moved = await retryForApproval(teamId, [post]);
      if (moved.length === 0) return notFailed();
      return NextResponse.json({ ok: true, status: "pending_approval" });
    }

    // Only while still failed: a second Retry must not put a post the worker already claimed back to scheduled.
    const { data: updated, error } = await supabaseAdmin
      .from("scheduled_posts")
      .update({ status: "scheduled", last_error: null })
      .eq("id", id)
      .eq("status", "failed")
      .select("id");

    if (error) return NextResponse.json({ ok: false, error: error.message }, { status: 500 });
    if (!updated || updated.length === 0) return notFailed();

    return NextResponse.json({ ok: true, status: "scheduled" });
  } catch (e: any) {
    return NextResponse.json({ ok: false, error: e?.message || "Unknown error" }, { status: 500 });
  }
}
