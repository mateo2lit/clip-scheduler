import { NextResponse } from "next/server";
import { getTeamContext } from "@/lib/teamAuth";
import { supabaseAdmin } from "@/lib/supabaseAdmin";

/** Reconcile a lost response before asking for another render or scheduling again. */
export async function POST(req: Request) {
  const result = await getTeamContext(req);
  if (!result.ok) return result.error;
  const {teamId, userId} = result.ctx;
  const {ids} = (await req.json().catch(() => null)) ?? {};
  if (!Array.isArray(ids) || !ids.length || ids.length > 100 ||
      ids.some(id => typeof id !== "string" || !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(id))) {
    return NextResponse.json({error:"Invalid deliveries."}, {status:400});
  }
  const {data, error} = await supabaseAdmin.from("scheduled_posts")
    .select("id, group_id, upload_id, platform_account_id, scheduled_for, status")
    .eq("team_id", teamId).eq("user_id", userId).in("id", ids);
  if (error || !data) return NextResponse.json({error:"Couldn't check Scheduled. Please retry."}, {status:503});
  return NextResponse.json({ok:true, posts:data});
}
