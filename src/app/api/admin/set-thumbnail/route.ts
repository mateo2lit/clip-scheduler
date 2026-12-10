import { NextRequest, NextResponse } from "next/server";
import { getTeamContext, requireOwnerOrAdmin } from "@/lib/teamAuth";
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { isOwnStoragePath, FOREIGN_PATH_MESSAGE } from "@/lib/ownership";

export async function POST(req: NextRequest) {
  const result = await getTeamContext(req);
  if (!result.ok) return result.error;

  const { userId, teamId, role } = result.ctx;
  const denied = requireOwnerOrAdmin(role);
  if (denied) return denied;

  const { uploadId, thumbnailPath } = await req.json();
  if (!uploadId || !thumbnailPath) return NextResponse.json({ ok: false, error: "Missing fields" }, { status: 400 });
  if (!isOwnStoragePath(thumbnailPath, { teamId, userId })) {
    return NextResponse.json({ ok: false, error: FOREIGN_PATH_MESSAGE }, { status: 403 });
  }

  // Verify this upload belongs to this user's team
  const { data: upload } = await supabaseAdmin
    .from("uploads")
    .select("id, team_id")
    .eq("id", uploadId)
    .eq("team_id", teamId)
    .maybeSingle();

  if (!upload) return NextResponse.json({ error: "Upload not found" }, { status: 404 });

  // Update thumbnail_path on this team's scheduled_posts for this upload
  await supabaseAdmin
    .from("scheduled_posts")
    .update({ thumbnail_path: thumbnailPath })
    .eq("upload_id", uploadId)
    .eq("team_id", teamId)
    .neq("status", "pending_approval");
  // The cover is part of what is approved: on posts waiting for approval a new cover also restarts
  // pending_since, so an approval page opened before it can't approve the post. Done second, so a
  // post approved in between keeps the cover its approver saw.
  await supabaseAdmin
    .from("scheduled_posts")
    .update({ thumbnail_path: thumbnailPath, pending_since: new Date().toISOString() })
    .eq("upload_id", uploadId)
    .eq("team_id", teamId)
    .eq("status", "pending_approval");

  return NextResponse.json({ ok: true });
}
