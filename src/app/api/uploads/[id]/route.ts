import { NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { getTeamContext } from "@/lib/teamAuth";
import { isOwnStoragePath } from "@/lib/ownership";
import { deleteUpload } from "@/lib/uploadDeletion";

export const runtime = "nodejs";

export async function GET(req: Request, props: { params: Promise<{ id: string }> }) {
  const params = await props.params;
  try {
    const result = await getTeamContext(req);
    if (!result.ok) return result.error;
    const { teamId } = result.ctx;

    const { data, error } = await supabaseAdmin
      .from("uploads")
      .select("id, bucket, file_path, file_size, render_status, render_job_id, user_id")
      .eq("id", params.id)
      .eq("team_id", teamId)
      .single();

    if (error || !data) {
      return NextResponse.json({ ok: false, error: "Upload not found." }, { status: 404 });
    }

    // Only sign a file in the team's folder or the uploader's own; a row pointing anywhere
    // else gets no link.
    const { user_id, ...upload } = data;
    const own = isOwnStoragePath(upload.file_path, { teamId, userId: user_id });
    const { data: signed } = own
      ? await supabaseAdmin.storage.from(upload.bucket).createSignedUrl(upload.file_path, 3600)
      : { data: null };

    return NextResponse.json({ ok: true, upload, signedUrl: signed?.signedUrl ?? null });
  } catch (e: any) {
    return NextResponse.json({ ok: false, error: e?.message || "Unknown error" }, { status: 500 });
  }
}

/**
 * Deletes one video from storage. Refused with 409 while a post that hasn't gone out or a running
 * job uses it. A failed post needs `?confirm=1` (the answer then has `needs_confirm`), because it
 * can't be retried without its video.
 */
export async function DELETE(req: Request, props: { params: Promise<{ id: string }> }) {
  const params = await props.params;
  const result = await getTeamContext(req);
  if (!result.ok) return result.error;
  const { teamId, userId, role } = result.ctx;
  if (!/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(params.id)) {
    return NextResponse.json({ ok: false, error: "Upload not found." }, { status: 404 });
  }

  const confirmed = new URL(req.url).searchParams.get("confirm") === "1";
  const deleted = await deleteUpload(supabaseAdmin, { uploadId: params.id, teamId, userId, role, confirmed });
  if (deleted.ok) return NextResponse.json(deleted);
  const { status, ...answer } = deleted;
  return NextResponse.json(answer, { status });
}
