import { NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { getTeamContext } from "@/lib/teamAuth";

export const runtime = "nodejs";

/**
 * Signed upload URL for one clip a browser cut from a large-file job. Issued
 * server-side, like /api/ai-clips/prepare does for the small path, so the
 * upload doesn't depend on the user's own Storage permissions.
 */
export async function POST(req: Request, props: { params: Promise<{ id: string }> }) {
  const params = await props.params;
  try {
    const result = await getTeamContext(req);
    if (!result.ok) return result.error;
    const { teamId } = result.ctx;

    const body = await req.json().catch(() => null);
    const index = body?.index;
    if (!Number.isInteger(index) || index < 0 || index > 50) {
      return NextResponse.json({ ok: false, error: "Bad clip index." }, { status: 400 });
    }

    const { data: job } = await supabaseAdmin
      .from("ai_clip_jobs")
      .select("id, status, processing_path, result_moments_json")
      .eq("id", params.id)
      .eq("team_id", teamId)
      .single();
    if (!job) return NextResponse.json({ ok: false, error: "Job not found." }, { status: 404 });
    if (job.processing_path !== "large" || job.status !== "done") {
      return NextResponse.json({ ok: false, error: "This job isn't waiting for clips." }, { status: 409 });
    }

    const moment = Array.isArray(job.result_moments_json) && job.result_moments_json[index];
    if (!moment) return NextResponse.json({ ok: false, error: "Unknown moment." }, { status: 400 });
    if (moment.upload_id) {
      return NextResponse.json({ ok: false, error: "Clip already saved. Refresh the project." }, { status: 409 });
    }
    const prefix = `${teamId}/ai_${job.id}_${index}_`;
    if (body.uploadedPath != null) {
      // /uploads/create may have committed before its response was lost. Look
      // up that one object before retrying so it doesn't use storage twice.
      if (typeof body.uploadedPath !== "string" || !body.uploadedPath.startsWith(prefix)) {
        return NextResponse.json({ ok: false, error: "Unknown upload." }, { status: 400 });
      }
      const { data, error } = await supabaseAdmin.from("uploads").select("id")
        .eq("team_id", teamId).eq("file_path", body.uploadedPath).eq("storage_deleted", false)
        .limit(1).maybeSingle();
      if (error) return NextResponse.json({ ok: false, error: "Couldn't check your clip." }, { status: 503 });
      return NextResponse.json({ ok: true, existingId: data?.id ?? null });
    }
    const path = prefix + crypto.randomUUID() + ".mp4";
    const { data, error } = await supabaseAdmin.storage.from("clips").createSignedUploadUrl(path);
    if (error || !data) {
      return NextResponse.json({ ok: false, error: "Could not create upload URL." }, { status: 500 });
    }
    return NextResponse.json({ ok: true, path, uploadUrl: data.signedUrl });
  } catch {
    return NextResponse.json({ ok: false, error: "Couldn't prepare your clip." }, { status: 500 });
  }
}
