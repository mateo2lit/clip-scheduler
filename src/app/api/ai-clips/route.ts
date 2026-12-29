import { NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { getTeamContext } from "@/lib/teamAuth";
import { reapStaleAiClipJobs } from "@/lib/aiClipJobs";

import { minutesUsedThisMonth } from "@/lib/aiClipMinutes";

export const runtime = "nodejs";

const PAGE_SIZE = 20;
// Preserve Postgres microseconds when paging across nearly simultaneous jobs.
const CURSOR = /^(\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,6})?(?:Z|[+-]\d\d:\d\d))~([0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12})$/i;

export async function GET(req: Request) {
  try {
    const result = await getTeamContext(req);
    if (!result.ok) return result.error;
    const { teamId } = result.ctx;

    const before = new URL(req.url).searchParams.get("before");
    const cursor = before?.match(CURSOR);
    if (before && (!cursor || !Number.isFinite(Date.parse(cursor[1])))) {
      return NextResponse.json({ok:false, error:"Invalid project page."}, {status:400});
    }

    // The page treats any non-terminal job as the active one and renders a
    // progress card for it. Closing abandoned jobs before the read stops a dead
    // row from showing a bar that will never move.
    if (!cursor) await reapStaleAiClipJobs(teamId);

    let query = supabaseAdmin
      .from("ai_clip_jobs")
      .select(
        "id, team_id, clip_count, source_duration_minutes, status, processing_path, clips_generated, result_upload_ids, result_titles, result_moments_json, error, created_at, updated_at"
      )
      .eq("team_id", teamId);
    if (cursor) {
      const [, time, id] = cursor;
      query = query.or("created_at.lt."+time+",and(created_at.eq."+time+",id.lt."+id+")");
    }
    const { data, error } = await query.order("created_at", {ascending:false})
      .order("id", {ascending:false}).limit(PAGE_SIZE+1);

    if (error || !data) {
      return NextResponse.json({ ok: false, error: "Could not load your projects. Please try again." }, { status: 500 });
    }

    // Compute credits used this month
    const creditsUsed = cursor ? undefined : await minutesUsedThisMonth(supabaseAdmin, teamId);
    if (creditsUsed === null) return NextResponse.json(
      { ok: false, error: "Couldn't check your remaining minutes. Please try again." }, {status: 503}
    );

    const last = data[PAGE_SIZE-1];
    const next = data.length>PAGE_SIZE ? last.created_at+"~"+last.id : null;
    return NextResponse.json({ ok: true, next, data: data.slice(0,PAGE_SIZE).map(row=>({
      ...row,
      result_moments_json: Array.isArray(row.result_moments_json)
        ? row.result_moments_json.map((m:any,i:number)=>({index:m?.index??i,score:m?.score})) : null
    })), creditsUsed });
  } catch (e: any) {
    return NextResponse.json(
      { ok: false, error: "Could not load your projects. Please try again." },
      { status: 500 }
    );
  }
}
