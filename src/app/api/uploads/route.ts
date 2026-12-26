import { NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { getTeamContext } from "@/lib/teamAuth";
import { storedVideos } from "@/lib/uploadList";

export const runtime = "nodejs";

/** GET: the team's stored videos that no waiting post uses, newest first, and whether it has any video at all. */
export async function GET(req: Request) {
  const result = await getTeamContext(req);
  if (!result.ok) return result.error;
  const { teamId, userId, role } = result.ctx;

  const list = await storedVideos(supabaseAdmin, { teamId, userId, role });
  if (!list) return NextResponse.json({ ok: false, error: "Couldn't load your videos. Please try again." }, { status: 500 });
  return NextResponse.json({ ok: true, ...list });
}
