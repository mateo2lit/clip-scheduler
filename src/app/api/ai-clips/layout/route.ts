import { NextResponse } from "next/server";
import { getTeamContext } from "@/lib/teamAuth";
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { boundedSplit } from "@/lib/aiClips/postSlots";

export async function GET(req: Request) {
  const auth = await getTeamContext(req);
  if (!auth.ok) return auth.error;
  const {data,error} = await supabaseAdmin.from("ai_clip_layouts").select("*").eq("team_id",auth.ctx.teamId).maybeSingle();
  if(error) return NextResponse.json({ok:false,layout:null},{status:503});
  return NextResponse.json({ok:true,layout:data?.layout ?? null});
}

export async function POST(req: Request) {
  const auth = await getTeamContext(req);
  if (!auth.ok) return auth.error;
  const body = await req.json().catch(()=>null);
  if (body?.teamId !== auth.ctx.teamId) return NextResponse.json({ok:false},{status:403});
  const {data} = await supabaseAdmin.from("teams").select("*").eq("id",auth.ctx.teamId).single();
  if (data?.plan !== "team" || !["active","trialing"].includes(data.plan_status))
    return NextResponse.json({ok:false},{status:403});
  const layout={boxes:boundedSplit(body.boxes ?? {}),on:body.on===true};
  const {error} = await supabaseAdmin.from("ai_clip_layouts").upsert({team_id:auth.ctx.teamId,layout});
  return NextResponse.json({ok:!error},{status:error?503:200});
}
