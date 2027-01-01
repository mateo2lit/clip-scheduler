import { storageLimitBytes, type StorageTeam } from "@/lib/storageLimits";
import { isOwnStoragePath } from "@/lib/ownership";

/** Whether a team may add a video: its plan runs and the file fits in the space it has left. */

const GB = 1024 * 1024 * 1024;
/** PostgREST returns at most 1000 rows per request. */
const PAGE = 1000;

type Db = { from(table: string): any; storage: { from(bucket: string): any } };

/** Bytes the team stores now, or null when that can't be read. */
export async function activeStorageBytes(db: Db, teamId: string): Promise<number | null> {
  let total = 0;
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await db
      .from("uploads")
      .select("file_size")
      .eq("team_id", teamId)
      .eq("storage_deleted", false)
      .not("file_size", "is", null)
      .order("id", { ascending: true })
      .range(from, from + PAGE - 1);
    if (error) {
      console.error("[uploads] could not read the storage used:", error.message);
      return null;
    }
    const rows: { file_size: number | null }[] = data ?? [];
    total += rows.reduce((sum, row) => sum + (row.file_size ?? 0), 0);
    if (rows.length < PAGE) return total;
  }
}

export type Refusal = { status: number; error: string };

/** Why the plan doesn't allow uploads, or null when it does. */
export function planRefusal(team: { plan_status?: string | null } | null): Refusal | null {
  const status = team?.plan_status;
  return status === "trialing" || status === "active" ? null : { status: 403, error: "Subscribe to upload videos" };
}

/** Rounded down, so "left" never promises more than there is. */
const inGB = (bytes: number) => `${Math.floor((Math.max(0, bytes) / GB) * 10) / 10} GB`;

/** Why a file of `size` bytes doesn't fit, or null when it does. */
export function spaceRefusal(size: number, usedBytes: number, team: StorageTeam | null): Refusal | null {
  const limit = storageLimitBytes(team);
  if (usedBytes + size <= limit) return null;
  return {
    status: 403,
    error: `Storage limit reached (${limit / GB} GB). You have ${inGB(limit - usedBytes)} left, and this video doesn't fit. Some videos are removed from storage once every post using them is out. If you need space, email support@clipdash.org.`,
  };
}

/** A refused file must be at most this old to be removed. */
const JUST_UPLOADED_MS = 24 * 60 * 60 * 1000;

/**
 * Removes a file that was uploaded just now and then refused, so it doesn't stay in storage where
 * nobody can see or use it. Leaves it alone unless all of this is certain:
 * - it is directly in the team's own folder, under a name the upload page gives (`<time>-<name>`),
 *   which clips, imports, thumbnails and brand files don't have;
 * - Storage says it was made within the last day;
 * - no upload, of any team, uses it.
 * Never throws.
 */
export async function removeRefusedUpload(
  db: Db,
  file: { bucket: string; path: string; teamId: string; createdAt?: string | null },
  now: number = Date.now()
): Promise<boolean> {
  try {
    const { bucket, path, teamId } = file;
    if (!teamId || !isOwnStoragePath(path, { teamId, userId: "" })) return false;
    if (!/^\d{13}-[^/]+$/.test(path.slice(teamId.length + 1))) return false;
    const age = now - Date.parse(file.createdAt ?? "");
    if (!(age <= JUST_UPLOADED_MS)) return false;

    const { data: rows, error } = await db.from("uploads").select("id").eq("file_path", path).limit(1);
    if (error || !Array.isArray(rows) || rows.length > 0) return false;

    const { error: removeError } = await db.storage.from(bucket).remove([path]);
    if (removeError) console.error("[uploads] could not remove a refused file:", removeError.message);
    return !removeError;
  } catch (e: any) {
    console.error("[uploads] could not remove a refused file:", e?.message);
    return false;
  }
}
