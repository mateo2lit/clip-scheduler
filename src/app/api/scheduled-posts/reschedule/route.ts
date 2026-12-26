import { NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { getTeamContext } from "@/lib/teamAuth";
import { isPastTime, PAST_TIME_MESSAGE } from "@/lib/postingRules";

export const runtime = "nodejs";

export async function PATCH(req: Request) {
  try {
    const result = await getTeamContext(req);
    if (!result.ok) return result.error;
    const { teamId } = result.ctx;

    const body = await req.json().catch(() => ({}));
    const { groupId, scheduledFor } = body;

    if (!groupId || !scheduledFor) {
      return NextResponse.json({ ok: false, error: "groupId and scheduledFor required" }, { status: 400 });
    }

    if (typeof scheduledFor !== "string" || Number.isNaN(Date.parse(scheduledFor))) {
      return NextResponse.json({ ok: false, error: "That isn't a valid date." }, { status: 400 });
    }
    if (isPastTime(scheduledFor)) {
      return NextResponse.json({ ok: false, error: PAST_TIME_MESSAGE, code: "past_time" }, { status: 400 });
    }

    const { data: moved, error } = await supabaseAdmin
      .from("scheduled_posts")
      .update({ scheduled_for: scheduledFor })
      .eq("team_id", teamId)
      .eq("status", "scheduled")
      .or(`group_id.eq.${groupId},and(id.eq.${groupId},group_id.is.null)`)
      .select("id");

    if (error) return NextResponse.json({ ok: false, error: error.message }, { status: 500 });
    if (!moved || moved.length === 0) {
      return NextResponse.json({ ok: false, error: "This post is no longer waiting, so its time can't be changed." }, { status: 409 });
    }

    return NextResponse.json({ ok: true, updated: moved.length });
  } catch (e: any) {
    return NextResponse.json({ ok: false, error: e?.message || "Unknown error" }, { status: 500 });
  }
}
