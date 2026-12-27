// Upload tickets of an API key or a connected app that was just cut off.
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { getUploadsBucket } from "@/lib/uploadsBucket";

/**
 * The pending upload tickets of `actor` ("key:<id>" or "oauth:<connection id>") can never be completed
 * once it is revoked: mark them expired (releasing their storage reservations) and delete any file
 * already uploaded for them, which would otherwise sit in storage outside every limit and cleanup.
 * Tickets already uploaded or completed are left alone. Best effort: the revoke has happened, so
 * failures are logged (short tags, no paths), never thrown.
 */
export async function expireActorTickets(teamId: string, actor: string): Promise<void> {
  const expired = await supabaseAdmin
    .from("upload_tickets")
    .update({ status: "expired" })
    .eq("team_id", teamId)
    .eq("actor", actor)
    .eq("status", "pending")
    .select("object_path");
  if (expired.error) {
    console.error("[api] expiring a revoked key's upload tickets failed", expired.error.code ?? "");
    return;
  }
  const paths = (expired.data ?? []).map((t: { object_path: string | null }) => t.object_path).filter((p): p is string => !!p);
  if (paths.length === 0) return;
  try {
    // A ticket with no file yet is simply absent from storage; remove() does not treat that as an error.
    const removed = await supabaseAdmin.storage.from(getUploadsBucket()).remove(paths);
    if (removed.error) console.error("[api] removing a revoked key's ticket files failed");
  } catch {
    console.error("[api] removing a revoked key's ticket files failed");
  }
}
