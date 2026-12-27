/** The videos a team has in storage that no waiting post uses. */

import { readAllRows } from "@/lib/postCounts";

export type StoredVideo = {
  id: string;
  name: string;
  size: number | null;
  created_at: string | null;
  /** Failed posts that would need this video for a retry. */
  failed_posts: number;
  /** False while its captions are being added, or when that went wrong. */
  ready: boolean;
  render_status: "rendering" | "failed" | null;
  thumbnail_path: string | null;
  can_delete: boolean;
};

type Db = { from(table: string): any };

export function videoSize(bytes: number | null | undefined): string | null {
  if (bytes == null) return null;
  if (bytes < 1048576) return `${Math.ceil(bytes / 1024)}\u00a0KB`;
  const mb = bytes / 1048576;
  return `${mb.toFixed(mb < 100 ? 1 : 0)}\u00a0MB`;
}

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

/** The caption workflow saves a matching cover even before a post uses the video. */
function captionCover(path: string | null, teamId: string) {
  const file = path?.split("/").pop();
  const clip = file && /^(ai_burned_[0-9a-f-]{36})\.mp4$/i.exec(file);
  return clip ? `${teamId}/thumbnails/${clip[1]}.jpg` : null;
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
  const thumbnails = new Map<string, string>();
  const failed = new Map<string, number>();
  for (let i = 0; i < uploads.length; i += IDS_PER_READ) {
    const ids = uploads.slice(i, i + IDS_PER_READ).map((u: any) => u.id);
    // By video only: an older post without a team still needs its video.
    const posts = await readAllRows<{ status: string; upload_id: string; team_id: string | null; thumbnail_path: string | null }>((from, to) =>
      db.from("scheduled_posts")
        .select("upload_id, status, team_id, thumbnail_path")
        .in("upload_id", ids)
        .order("created_at", { ascending: false })
        .order("id", { ascending: false })
        .range(from, to)
    );
    if (!posts) {
      console.error("[uploads/list] Couldn't read posts.");
      return null;
    }
    for (const p of posts) {
      if (p.thumbnail_path && p.team_id === who.teamId && !thumbnails.has(p.upload_id)) thumbnails.set(p.upload_id, p.thumbnail_path);
      if (p.status === "posted") continue;
      if (p.status === "failed") failed.set(p.upload_id, (failed.get(p.upload_id) ?? 0) + 1);
      else waiting.add(p.upload_id);
    }
  }

  return {
    has_any: uploads.length > 0,
    videos: uploads
      .filter((u: any) => !waiting.has(u.id))
      .map((u: any): StoredVideo => {
        const status = u.render_status === "rendering" || u.render_status === "failed" ? u.render_status : null;
        return {
          id: u.id,
          name: videoName(u.file_path),
          size: u.file_size ?? null,
          created_at: u.created_at ?? null,
          failed_posts: failed.get(u.id) ?? 0,
          thumbnail_path: thumbnails.get(u.id) ?? (status ? null : captionCover(u.file_path, who.teamId)),
          render_status: status,
          ready: !status,
          can_delete: u.user_id === who.userId || who.role === "owner" || who.role === "admin",
        };
      }),
  };
}
