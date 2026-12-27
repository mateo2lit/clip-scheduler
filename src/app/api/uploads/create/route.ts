import { freeRemaining } from "@/lib/freePosts";
import { NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { getTeamContext } from "@/lib/teamAuth";
import { activeStorageBytes, planRefusal, removeRefusedUpload, spaceRefusal, type Refusal } from "@/lib/uploadAllowance";
import { getUploadsBucket } from "@/lib/uploadsBucket";
import { isOwnStoragePath, FOREIGN_PATH_MESSAGE } from "@/lib/ownership";

export const runtime = "nodejs";

export async function POST(req: Request) {
  try {
    const result = await getTeamContext(req);
    if (!result.ok) return result.error;

    const { userId, teamId } = result.ctx;

    const { data: team, error: teamError } = await supabaseAdmin
      .from("teams")
      .select("*")
      .eq("id", teamId)
      .single();
    // Not knowing the plan is not the same as having none: the uploaded file is kept.
    if (teamError) {
      console.error("[uploads/create] could not read the plan:", teamError.message);
      return NextResponse.json({ ok: false, error: "Couldn't check your plan. Please try again." }, { status: 500 });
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

    // The file is already stored by now. One that isn't accepted is removed again.
    const refuse = async (refusal: Refusal) => {
      await removeRefusedUpload(supabaseAdmin, { bucket, path: file_path, teamId, createdAt: info.createdAt });
      return NextResponse.json({ ok: false, error: refusal.error }, { status: refusal.status });
    };
    const noPlan = ((await freeRemaining(supabaseAdmin, teamId, team)) > 0 ? null : planRefusal(team));
    if (noPlan) return refuse(noPlan);

    // Space that can't be read is no reason to turn an upload away.
    const noSpace = spaceRefusal(file_size, (await activeStorageBytes(supabaseAdmin, teamId)) ?? 0, team?.plan);
    if (noSpace) return refuse(noSpace);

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
