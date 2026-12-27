import { isOwnStoragePath } from "@/lib/ownership";
import { renderGate } from "@/lib/renderGate";

/**
 * Deleting one video from storage because the user asked. The row stays (posts, projects and
 * conversions point at it) and is marked `storage_deleted`, as when a posted video is cleaned up.
 */
export type DeleteUploadResult =
  | { ok: true; freed_bytes: number }
  | { ok: false; status: number; error: string; needs_confirm?: true; failed_count?: number };

type Db = { from(table: string): any; storage: { from(bucket: string): any } };

/** A job that hasn't moved for this long is dead: every runner gives up after 90 minutes or less. */
const JOB_ALIVE_MS = 3 * 60 * 60 * 1000;

const FINISHED = ["posted", "failed"];
const STILL_PROCESSING = "This video is still being processed. Try again when that's done.";
const TRY_AGAIN = "Something went wrong and nothing was deleted. Please try again.";

const refuse = (status: number, error: string) => ({ ok: false as const, status, error });

class ReadError extends Error {}

async function rowsOf(query: PromiseLike<{ data: any; error: any }>, what: string): Promise<any[]> {
  const { data, error } = await query;
  // Without an answer it isn't known whether something uses the video, so it stays.
  if (error) throw new ReadError(`${what}: ${error.message}`);
  return data ?? [];
}

/** Statuses of the posts that use this video, whatever team or group they are in. */
async function postStatuses(db: Db, uploadId: string): Promise<string[]> {
  const rows = await rowsOf(db.from("scheduled_posts").select("status").eq("upload_id", uploadId), "posts");
  return rows.map((p) => p.status);
}

function waitingPostsMessage(count: number): string {
  return count === 1
    ? "A post that hasn't gone out yet uses this video. Delete that post first, or wait until it's posted."
    : `${count} posts that haven't gone out yet use this video. Delete those posts first, or wait until they're posted.`;
}

/** True when a conversion, a caption or overlay render, or an AI Clips job is working with this video. */
async function hasRunningJob(db: Db, upload: { id: string; file_path: string }, teamId: string, now: number): Promise<boolean> {
  const alive = new Date(now - JOB_ALIVE_MS).toISOString();
  const active = (table: string, column: string, value: string, statuses: string[]) =>
    rowsOf(
      db.from(table).select("id").eq(column, value).eq("team_id", teamId).in("status", statuses).gte("updated_at", alive).limit(1),
      table
    );
  const jobs = await Promise.all([
    active("vertical_conversions", "source_upload_id", upload.id, ["pending", "processing"]),
    active("overlay_burn_jobs", "source_upload_id", upload.id, ["pending", "transcribing", "burning"]),
    active("ai_clip_burn_jobs", "source_clip_path", upload.file_path, ["pending", "burning"]),
  ]);
  if (jobs.some((rows) => rows.length > 0)) return true;

  // An AI Clips job lists its clips only when it ends, so while one runs its files are told by name.
  const jobId = /^ai_([0-9a-f-]{36})_\d+\.mp4$/i.exec(upload.file_path.split("/").pop() ?? "")?.[1];
  if (!jobId) return false;
  const running = await active("ai_clip_jobs", "id", jobId, ["pending", "uploading", "transcribing", "detecting", "cutting"]);
  return running.length > 0;
}

export async function deleteUpload(
  db: Db,
  opts: { uploadId: string; teamId: string; userId: string; role: string; confirmed: boolean; now?: number }
): Promise<DeleteUploadResult> {
  const { uploadId, teamId, userId, role, confirmed, now = Date.now() } = opts;
  try {
    const [upload] = await rowsOf(
      db.from("uploads").select("id, user_id, bucket, file_path, file_size, storage_deleted, render_status, render_started_at")
        .eq("id", uploadId).eq("team_id", teamId).limit(1),
      "upload"
    );
    if (!upload) return refuse(404, "Upload not found.");
    if (upload.user_id !== userId && role !== "owner" && role !== "admin") {
      return refuse(403, "Only the person who uploaded this video, or a team owner or admin, can delete it.");
    }
    if (upload.storage_deleted === true) return { ok: true, freed_bytes: 0 };
    if (!isOwnStoragePath(upload.file_path, { teamId, userId: upload.user_id })) {
      console.error("[uploads/delete] the file is outside the team's and uploader's folders. upload:", uploadId);
      return refuse(409, "This video can't be deleted here. Please contact support.");
    }

    const statuses = await postStatuses(db, uploadId);
    const waiting = statuses.filter((s) => !FINISHED.includes(s)).length;
    if (waiting > 0) return refuse(409, waitingPostsMessage(waiting));
    if (renderGate(upload, now) === "wait" || (await hasRunningJob(db, upload, teamId, now))) {
      return refuse(409, STILL_PROCESSING);
    }
    const failed = statuses.filter((s) => s === "failed").length;
    if (failed > 0 && !confirmed) {
      return {
        ...refuse(409, `${failed === 1 ? "A failed post uses" : `${failed} failed posts use`} this video. Without it you can't retry ${failed === 1 ? "that post" : "those posts"}.`),
        needs_confirm: true,
        failed_count: failed,
      };
    }

    // Marked first: from then on no new post or job can use the video. Then a last look for one that
    // was made in between, and only then the file goes.
    const mark = async (deleted: boolean) => {
      const { error } = await db.from("uploads").update({ storage_deleted: deleted }).eq("id", uploadId).eq("team_id", teamId);
      if (error) throw new ReadError(`mark ${deleted}: ${error.message}`);
    };
    await mark(true);
    try {
      const added = (await postStatuses(db, uploadId)).filter((s) => !FINISHED.includes(s)).length;
      if (added > 0) {
        await mark(false);
        return refuse(409, waitingPostsMessage(added));
      }
      if (await hasRunningJob(db, upload, teamId, now)) {
        await mark(false);
        return refuse(409, STILL_PROCESSING);
      }
      // Another row can name the same file; then only this row goes.
      const others = await rowsOf(
        db.from("uploads").select("id").eq("file_path", upload.file_path).eq("storage_deleted", false).neq("id", uploadId).limit(1),
        "other uploads"
      );
      if (others.length > 0) return { ok: true, freed_bytes: 0 };
      const { error } = await db.storage.from(upload.bucket).remove([upload.file_path]);
      if (error) throw new Error(`storage: ${error.message}`);
    } catch (e) {
      await mark(false);
      throw e;
    }
    return { ok: true, freed_bytes: Number(upload.file_size) || 0 };
  } catch (e: any) {
    console.error("[uploads/delete] failed:", e?.message);
    return refuse(500, TRY_AGAIN);
  }
}
