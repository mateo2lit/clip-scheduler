import { NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { getTeamContext } from "@/lib/teamAuth";

export async function POST(req: Request, props: { params: Promise<{ id: string }> }) {
  const params = await props.params;
  const auth = await getTeamContext(req);
  if (!auth.ok) return auth.error;
  const { teamId, userId } = auth.ctx;
  const {data, error} = await supabaseAdmin.from("ai_clip_jobs")
    .update({status: "failed", error: "Cancelled. No minutes used.", updated_at: new Date().toISOString()})
    .eq("id", params.id).eq("team_id",teamId).eq("user_id",userId)
    .in("status", ["pending","uploading","transcribing","detecting","cutting"])
    .select("id").maybeSingle();
  return NextResponse.json({ok: !!data}, {status: error ? 500 : data ? 200 : 409});
}
