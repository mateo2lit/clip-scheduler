import { NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { getTeamContext } from "@/lib/teamAuth";
import { buildPostEdit } from "@/lib/scheduledPostEdit";
import { freePostRefusal } from "@/lib/freePosts";

export const runtime = "nodejs";

/** Posts that haven't started publishing and may be removed: scheduled, waiting for approval, or failed. */
const REMOVABLE = ["scheduled", "pending_approval", "failed"];

/**
 * PATCH /api/scheduled-posts/[id]
 * Edits one platform's post. Body: any of { title, description, scheduled_for }; only the fields
 * sent are changed ("" or null clears a text field). Answers { ok: true, post } with the saved row.
 * A post waiting for approval is edited on the approval page, not here.
 */
export async function PATCH(req: Request, props: { params: Promise<{ id: string }> }) {
  const params = await props.params;
  try {
    const result = await getTeamContext(req);
    if (!result.ok) return result.error;
    const { teamId } = result.ctx;

    const { id } = params;
    if (!id) return NextResponse.json({ ok: false, error: "Missing post id" }, { status: 400 });

    const body = await req.json().catch(() => ({}));

    // Verify the post belongs to this team and is still scheduled
    const { data: post } = await supabaseAdmin
      .from("scheduled_posts")
      .select("*")
      .eq("id", id)
      .maybeSingle();

    if (!post) return NextResponse.json({ ok: false, error: "Post not found" }, { status: 404 });
    if (post.team_id !== teamId) return NextResponse.json({ ok: false, error: "Forbidden" }, { status: 403 });
    if (post.status !== "scheduled") return NextResponse.json({ ok: false, error: "Only scheduled posts can be edited" }, { status: 409 });

    const edit = buildPostEdit(post, body && typeof body === "object" ? body : {});
    if ("error" in edit) return NextResponse.json({ ok: false, error: edit.error }, { status: 400 });

    // Still scheduled at the moment of saving: the worker may have picked it up since the check.
    const { data: updated, error } = await supabaseAdmin
      .from("scheduled_posts")
      .update(edit.updates)
      .eq("id", id)
      .eq("status", "scheduled")
      .select()
      .maybeSingle();

    if (error) {
      const refusal = freePostRefusal(error.message);
      if (refusal) return NextResponse.json({ ok: false, error: refusal.error }, { status: refusal.status });
      return NextResponse.json({ ok: false, error: error.message }, { status: 500 });
    }
    if (!updated) {
      return NextResponse.json({ ok: false, error: "This post is already being published, so it can't be changed." }, { status: 409 });
    }

    return NextResponse.json({ ok: true, post: updated });
  } catch (e: any) {
    return NextResponse.json({ ok: false, error: e?.message || "Unknown error" }, { status: 500 });
  }
}

/** DELETE /api/scheduled-posts/[id]: cancels a post that is scheduled or waiting for approval, or removes a failed one. */
export async function DELETE(req: Request, props: { params: Promise<{ id: string }> }) {
  const params = await props.params;
  try {
    const result = await getTeamContext(req);
    if (!result.ok) return result.error;
    const { teamId } = result.ctx;

    const { id } = params;
    if (!id) return NextResponse.json({ ok: false, error: "Missing post id" }, { status: 400 });

    const { data: post } = await supabaseAdmin
      .from("scheduled_posts")
      .select("id, status, team_id")
      .eq("id", id)
      .maybeSingle();

    if (!post) return NextResponse.json({ ok: false, error: "Not found" }, { status: 404 });
    if (post.team_id !== teamId) return NextResponse.json({ ok: false, error: "Forbidden" }, { status: 403 });
    if (!REMOVABLE.includes(post.status)) {
      return NextResponse.json({ ok: false, error: "not_scheduled" }, { status: 409 });
    }

    // Only while it still has that status: once the worker has it, it is going out, and deleting
    // the row would only hide that.
    const { data: removed, error } = await supabaseAdmin
      .from("scheduled_posts")
      .delete()
      .eq("id", id)
      .eq("status", post.status)
      .select("id");

    if (error) return NextResponse.json({ ok: false, error: error.message }, { status: 500 });
    if (!removed || removed.length === 0) return NextResponse.json({ ok: false, error: "not_scheduled" }, { status: 409 });

    return NextResponse.json({ ok: true });
  } catch (e: any) {
    return NextResponse.json({ ok: false, error: e?.message || "Unknown error" }, { status: 500 });
  }
}
