import { NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { getTeamContext } from "@/lib/teamAuth";
import { storageLimitBytes } from "@/lib/storageLimits";
import { getUploadsBucket } from "@/lib/uploadsBucket";
import { isOwnStoragePath, FOREIGN_PATH_MESSAGE } from "@/lib/ownership";

export const runtime = "nodejs";

export async function POST(req: Request) {
  try {
    const result = await getTeamContext(req);
    if (!result.ok) return result.error;

    const { userId, teamId } = result.ctx;

    // Check plan status — block uploads without active plan
    const { data: team } = await supabaseAdmin
      .from("teams")
      .select("plan_status, plan")
      .eq("id", teamId)
      .single();

    const status = team?.plan_status;
    if (status !== "trialing" && status !== "active") {
      return NextResponse.json(
        { ok: false, error: "Subscribe to upload videos" },
        { status: 403 }
      );
    }

    const body = await req.json().catch(() => ({}));
    const bucket = getUploadsBucket();

    if (body?.bucket !== bucket) {
      return NextResponse.json({ ok: false, error: "Unknown storage bucket." }, { status: 400 });
    }

    const file_path = body.file_path;
    // `<team>/api/...` is where API upload tickets put their files; each of those already has (or
    // will get) its own uploads row, and a second row on the same object could outlive its file.
    // The composer and AI Clips never write there.
    const inApiFolder = typeof file_path === "string" && file_path.split("/")[1] === "api";
    if (!isOwnStoragePath(file_path, { teamId, userId }) || inApiFolder) {
      return NextResponse.json({ ok: false, error: FOREIGN_PATH_MESSAGE }, { status: 403 });
    }

    // Use the size Storage reports for the object, never the size the client declares.
    const { data: info, error: infoError } = await supabaseAdmin.storage.from(bucket).info(file_path);
    const file_size = Number(info?.size);
    if (infoError) console.error("[uploads/create] storage info failed:", infoError.message);
    if (infoError || !info || !Number.isFinite(file_size) || file_size <= 0) {
      return NextResponse.json(
        { ok: false, error: "We couldn't find the uploaded file. Please upload it again." },
        { status: 400 }
      );
    }

    // Check active storage usage against plan limit
    const planLimit = storageLimitBytes(team?.plan);

    const { data: usageRows } = await supabaseAdmin
      .from("uploads")
      .select("file_size")
      .eq("team_id", teamId)
      .eq("storage_deleted", false)
      .not("file_size", "is", null);

    const activeBytes = (usageRows ?? []).reduce((sum: number, row: any) => sum + (row.file_size ?? 0), 0);
    if (activeBytes + file_size > planLimit) {
      const limitGB = planLimit / (1024 * 1024 * 1024);
      return NextResponse.json(
        { ok: false, error: `Storage limit reached (${limitGB} GB). Delete drafts or wait for posted videos to be cleaned up.` },
        { status: 403 }
      );
    }

    // Insert with service role (bypasses RLS)
    const { data, error } = await supabaseAdmin
      .from("uploads")
      .insert({
        user_id: userId,
        team_id: teamId,
        bucket,
        file_path,
        file_size,
      })
      .select("id")
      .single();

    if (error) {
      return NextResponse.json({ ok: false, error: error.message }, { status: 500 });
    }

    return NextResponse.json({ ok: true, id: data.id });
  } catch (e: any) {
    return NextResponse.json(
      { ok: false, error: e?.message || "Unknown error" },
      { status: 500 }
    );
  }
}
