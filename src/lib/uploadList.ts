/** The videos a team has in storage that no waiting post uses. */

export type StoredVideo = {
  id: string;
  name: string;
  size: number | null;
  created_at: string | null;
  /** Failed posts that would need this video for a retry. */
  failed_posts: number;
  /** False while its captions are being added, or when that went wrong. */
  ready: boolean;
  can_delete: boolean;
};

type Db = { from(table: string): any };

/** A readable name for a stored file. Uploads are kept as "<time>-<name>", the rest under a job's id. */
export function videoName(filePath: string | null | undefined): string {
  const file = (filePath ?? "").split("/").pop() ?? "";
  const uploaded = /^\d{13}-(.+)$/.exec(file)?.[1];
  if (uploaded) return uploaded;
  if (/^ai_burned_/.test(file)) return "AI clip with captions";
  const clip = /^ai_.+_(\d+)\.\w+$/.exec(file)?.[1];
  if (clip) return `AI clip ${Number(clip) + 1}`;
  if (/_vertical\.\w+$/.test(file)) return "Vertical (9:16) version";
  if (/^overlay_burned_/.test(file)) return "Video with captions or overlays";
  if (/^[0-9a-f-]{36}\.\w+$/i.test(file)) return "Imported video";
  return file || "Video";
}

const NEWEST = 200;
const IDS_PER_READ = 50; // keeps the request address short

/** Null when it can't be read: an empty list would say there are no videos. */
export async function storedVideos(
  db: Db,
  who: { teamId: string; userId: string; role: string }
): Promise<{ has_any: boolean; videos: StoredVideo[] } | null> {
  const { data: uploads, error } = await db
    .from("uploads")
    .select("id, user_id, file_path, file_size, created_at, render_status")
    .eq("team_id", who.teamId)
    .eq("storage_deleted", false)
    .order("created_at", { ascending: false })
    .limit(NEWEST);
  if (error || !uploads) {
    console.error("[uploads/list] uploads:", error?.message);
    return null;
  }

  const waiting = new Set<string>();
  const failed = new Map<string, number>();
  for (let i = 0; i < uploads.length; i += IDS_PER_READ) {
    const ids = uploads.slice(i, i + IDS_PER_READ).map((u: any) => u.id);
    const { data: posts, error: postsError } = await db
      .from("scheduled_posts")
      .select("upload_id, status")
      .in("upload_id", ids)
      .neq("status", "posted");
    if (postsError || !posts) {
      console.error("[uploads/list] posts:", postsError?.message);
      return null;
    }
    for (const p of posts) {
      if (p.status === "failed") failed.set(p.upload_id, (failed.get(p.upload_id) ?? 0) + 1);
      else waiting.add(p.upload_id);
    }
  }

  return {
    has_any: uploads.length > 0,
    videos: uploads
      .filter((u: any) => !waiting.has(u.id))
      .map((u: any) => ({
        id: u.id,
        name: videoName(u.file_path),
        size: u.file_size ?? null,
        created_at: u.created_at ?? null,
        failed_posts: failed.get(u.id) ?? 0,
        ready: u.render_status !== "rendering" && u.render_status !== "failed",
        can_delete: u.user_id === who.userId || who.role === "owner" || who.role === "admin",
      })),
  };
}
