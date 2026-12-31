import { readFreeRemaining } from "@/lib/freePosts";
import { NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { getTeamContext } from "@/lib/teamAuth";
import { activeStorageBytes, planRefusal, spaceRefusal } from "@/lib/uploadAllowance";

export const runtime = "nodejs";

/**
 * POST { file_size } before a video is uploaded: 200 `{ ok: true }` when it may be, or the same
 * refusal /api/uploads/create would give after the upload. Create checks again with the real size.
 */
export async function POST(req: Request) {
  try {
    const result = await getTeamContext(req);
    if (!result.ok) return result.error;
    const { teamId } = result.ctx;

    const body = await req.json().catch(() => ({}));
    const size = Number(body?.file_size);
    if (!Number.isFinite(size) || size <= 0) {
      return NextResponse.json({ ok: false, error: "That file is empty. Pick another video." }, { status: 400 });
    }

    const { data: team, error: teamError } = await supabaseAdmin
      .from("teams")
      .select("*")
      .eq("id", teamId)
      .single();
    if (teamError) {
      console.error("[uploads/check] could not read the plan:", teamError.message);
      return NextResponse.json({ ok: false, error: "Couldn't check your plan. Please try again." }, { status: 500 });
    }

    // Space that can't be read is no reason to stop an upload; create checks it again.
    const refusal = ((await readFreeRemaining(supabaseAdmin, teamId, team)) > 0 ? null : planRefusal(team)) ?? spaceRefusal(size, (await activeStorageBytes(supabaseAdmin, teamId)) ?? 0, team?.plan);
    if (refusal) return NextResponse.json({ ok: false, error: refusal.error }, { status: refusal.status });
    return NextResponse.json({ ok: true });
  } catch (e: any) {
    return NextResponse.json({ ok: false, error: e?.message || "Unknown error" }, { status: 500 });
  }
}
