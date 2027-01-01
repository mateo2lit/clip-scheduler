import { NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { getTeamContext } from "@/lib/teamAuth";
import { ACTIVE_AI_CLIP_STATUSES } from "@/lib/aiClipJobStaleness";
import { CANCELLED_FREE, CANCELLED_WITH_CLIPS } from "@/lib/aiClips/cancelCopy";

/**
 * Cancels a running project. Without a saved clip it ends as "failed", which counts no minutes.
 * With one it ends as "done" with the clips it has, and the video counts in full.
 * Answers { ok, status, error }: how the project ended and the message saved on it.
 */
export async function POST(req: Request, props: { params: Promise<{ id: string }> }) {
  const params = await props.params;
  const auth = await getTeamContext(req);
  if (!auth.ok) return auth.error;
  const { teamId, userId } = auth.ctx;

  const close = (values: { status: "failed" | "done"; error: string; notify_email?: false }) =>
    supabaseAdmin.from("ai_clip_jobs")
      .update({ ...values, updated_at: new Date().toISOString() })
      .eq("id", params.id).eq("team_id", teamId).eq("user_id", userId)
      .in("status", [...ACTIVE_AI_CLIP_STATUSES]);
  // No clips is null or an empty list. Null never matches neq.
  const keepClips = () =>
    // The email says the project finished, so a cancelled one doesn't get it.
    close({ status: "done", error: CANCELLED_WITH_CLIPS, notify_email: false }).neq("result_upload_ids", "{}");
  const giveBack = () =>
    close({ status: "failed", error: CANCELLED_FREE }).or("result_upload_ids.is.null,result_upload_ids.eq.{}");

  // Each write checks the clips itself. A clip saved between the first two matches neither of them.
  // Clips are only ever added, so the third then matches, unless the project isn't running any more.
  for (const attempt of [keepClips, giveBack, keepClips]) {
    const { data, error } = await attempt().select("status, error").maybeSingle();
    if (error) return NextResponse.json({ ok: false }, { status: 500 });
    if (data) return NextResponse.json({ ok: true, status: data.status, error: data.error });
  }
  return NextResponse.json({ ok: false }, { status: 409 });
}
