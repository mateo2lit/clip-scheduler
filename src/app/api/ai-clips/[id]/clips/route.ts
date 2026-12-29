import { NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { getTeamContext } from "@/lib/teamAuth";
import { clipResultsFromMoments } from "@/lib/aiClips/clipResults";

export const runtime = "nodejs";

/**
 * Attaches the clips a browser cut for a large-file job (one per moment, in
 * result_moments_json order) so the project renders like a small-file job.
 * Titles and subtitles come from the job's own moments, not the request; the
 * browser only says which upload is which clip and where each clip really
 * starts (the keyframe it was cut on).
 */
export async function POST(req: Request, props: { params: Promise<{ id: string }> }) {
  const params = await props.params;
  try {
    const result = await getTeamContext(req);
    if (!result.ok) return result.error;
    const { teamId } = result.ctx;

    const body = await req.json().catch(() => null);
    const clips: { upload_id: string; start_sec: number }[] = Array.isArray(body?.clips) ? body.clips : [];

    const { data: job } = await supabaseAdmin
      .from("ai_clip_jobs")
      .select("id, team_id, status, processing_path, result_moments_json, result_upload_ids, updated_at")
      .eq("id", params.id)
      .eq("team_id", teamId)
      .single();

    if (!job) return NextResponse.json({ ok: false, error: "Job not found." }, { status: 404 });
    if (job.processing_path !== "large" || job.status !== "done") {
      return NextResponse.json({ ok: false, error: "This job isn't waiting for clips." }, { status: 409 });
    }

    const moments = Array.isArray(job.result_moments_json) ? job.result_moments_json : [];
    // One checkpoint per completed browser cut. Keep the old all-at-once request valid.
    if (body?.clip) {
      const {index, upload_id, start_sec} = body.clip;
      if (!Number.isInteger(index) || !moments[index] || typeof upload_id !== "string" ||
          !Number.isFinite(start_sec) || start_sec < 0 || start_sec >= moments[index].end_sec) {
        return NextResponse.json({ok:false,error:"Invalid clip."},{status:400});
      }
      const ids: string[] = job.result_upload_ids ?? [];
      const saved = moments[index];
      if (saved.upload_id === upload_id) return NextResponse.json({ok:true});
      if (saved.upload_id || ids.includes(upload_id) || ids.length >= moments.length) {
        return NextResponse.json({ok:false,error:"Already saved. Refresh the project."},{status:409});
      }
      const {data: owned, error: lookupError} = await supabaseAdmin.from("uploads").select("file_path")
        .eq("team_id",teamId).eq("id",upload_id).eq("storage_deleted", false).maybeSingle();
      if (lookupError) return NextResponse.json({ok:false,error:"Couldn't check this upload."},{status:503});
      if (!owned?.file_path?.startsWith(teamId+"/ai_"+job.id+"_"+index+"_")) {
        return NextResponse.json({ok:false,error:"Unknown clip."},{status:400});
      }
      // A clip at the end of a recording may have less than four seconds to extend.
      const mediaEnd=Number.isFinite(body.clip.end_sec)
        ? Math.min(body.clip.end_sec,saved.end_sec+4) : saved.end_sec+4;
      if(mediaEnd<=Math.max(start_sec,saved.start_sec)) {
        return NextResponse.json({ok:false,error:"Check the source video."},{status:400});
      }
      moments[index] = {...saved, upload_id, media_start:start_sec, media_end:mediaEnd,
        end_sec:Math.min(saved.end_sec,mediaEnd)};
      const ready = [...ids,upload_id].map(id => moments.find((m:any) => m.upload_id === id));
      const result = clipResultsFromMoments(ready, ready.map(m=>m.media_start));
      const {data: savedRow, error: writeError} = await supabaseAdmin.from("ai_clip_jobs").update({
        result_moments_json:moments, result_upload_ids:[...ids, upload_id], result_titles:result.titles,
        result_subtitles:result.subtitles, clips_generated:ready.length, updated_at:new Date().toISOString()
      }).eq("id",job.id).eq("updated_at",job.updated_at).eq("status","done").select("id").maybeSingle();
      if (writeError) return NextResponse.json({ok:false,error:"Couldn't save this clip."},{status:503});
      return savedRow ? NextResponse.json({ok:true}) :
        NextResponse.json({ok:false,error:"Project changed. Try again."},{status:409});
    }
    if (!moments.length || clips.length !== moments.length) {
      return NextResponse.json({ ok: false, error: "Expected one clip per moment." }, { status: 400 });
    }

    const uploadIds = clips.map((c) => c?.upload_id);
    if (new Set(uploadIds).size !== clips.length || clips.some((c, i) => !c?.upload_id ||
        typeof c.upload_id !== "string" || !Number.isFinite(c.start_sec) || c.start_sec < 0 || c.start_sec >= moments[i].end_sec)) {
      return NextResponse.json({ ok: false, error: "Invalid clips." }, { status: 400 });
    }
    // A legacy all-at-once save must not overwrite newer checkpoints.
    if (job.result_upload_ids?.length) {
      if (job.result_upload_ids.length === uploadIds.length && uploadIds.every((id, i) => id === job.result_upload_ids[i])) {
        return NextResponse.json({ ok: true });
      }
      return NextResponse.json({ ok: false, error: "Project changed. Refresh the project." }, { status: 409 });
    }
    const { data: owned } = await supabaseAdmin
      .from("uploads")
      .select("id")
      .eq("team_id", teamId)
      .eq("storage_deleted", false).in("id", uploadIds);
    if ((owned?.length ?? 0) !== new Set(uploadIds).size) {
      return NextResponse.json({ ok: false, error: "Unknown upload." }, { status: 400 });
    }

    const { titles, subtitles } = clipResultsFromMoments(moments, clips.map((c) => Number(c.start_sec)));

    const { data: saved, error } = await supabaseAdmin
      .from("ai_clip_jobs")
      .update({
        result_upload_ids: uploadIds,
        result_titles: titles,
        result_subtitles: subtitles,
        clips_generated: uploadIds.length,
        updated_at: new Date().toISOString(),
      })
      .eq("id", job.id).eq("status", "done").eq("updated_at", job.updated_at).select("id").maybeSingle();

    if (error) return NextResponse.json({ ok: false, error: "Couldn't save the clips." }, { status: 500 });
    if (!saved) return NextResponse.json({ ok: false, error: "Project changed. Refresh the project." }, { status: 409 });
    return NextResponse.json({ ok: true });
  } catch {
    return NextResponse.json({ ok: false, error: "Couldn't save your clips." }, { status: 500 });
  }
}
