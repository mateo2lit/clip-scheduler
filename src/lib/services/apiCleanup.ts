// Nightly cleanup for the API (called by the refresh-tokens worker after its own cleanups).
// Team-agnostic, idempotent, at most 500 candidates per step per run. Every write is conditional
// on the state it was read in, and every time comparison happens in the database. A failing step
// is logged with a short tag (no paths, ids or messages) and the next step still runs.
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { getUploadsBucket } from "@/lib/uploadsBucket";
import { audit } from "./audit";
import { IDEMPOTENCY_ABANDONED_MS, IDEMPOTENCY_TTL_MS } from "./idempotency";
import { PENDING_APPROVAL_DAYS } from "./limits";

export type ApiCleanupReport = {
  groups_expired: number;
  posts_expired: number;
  tickets_expired: number;
  /** Uploaded tickets whose uploads row was already written (a run that crashed before finishing). */
  tickets_completed: number;
  /** Expired or failed tickets whose leftover file was removed (or found to belong to an upload). */
  tickets_swept: number;
  uploads_deleted: number;
  rate_rows_pruned: number;
  idempotency_rows_pruned: number;
  audit_rows_pruned: number;
  /** Tags of the steps that failed (in whole or for some items). */
  errors: string[];
};

type Tag = "expire_approvals" | "stale_tickets" | "sweep_tickets" | "unused_uploads" | "prune_rate" | "prune_idempotency" | "prune_audit";

const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;
const BATCH = 500;
/** Ids per `.in(...)` filter, so request URLs stay short. */
const CHUNK = 100;
/** Unfinished tickets (and their signed upload URLs, which last 2 hours) are dead after this. */
const TICKET_STALE_MS = DAY_MS;
/** A claim this old belongs to a run that has ended (Vercel stops functions at 300 s). */
const DEAD_CLAIM_MS = 10 * 60_000;
/** A completed API upload with no post at all for this long is deleted. */
const UNUSED_UPLOAD_MS = 7 * DAY_MS;
const RATE_WINDOW_KEEP_MS = 2 * DAY_MS;
const AUDIT_KEEP_MS = 90 * DAY_MS;

const ago = (ms: number) => new Date(Date.now() - ms).toISOString();

function chunks<T>(list: T[]): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < list.length; i += CHUNK) out.push(list.slice(i, i + CHUNK));
  return out;
}

function dbFailure(what: string, error: { code?: string }): Error {
  return new Error(`${what} failed: ${error.code ?? ""}`.trim());
}

/** Storage answers "not found" for a missing object; that is not an error here. */
function isNotFound(error: { message?: string; statusCode?: string | number } | null): boolean {
  return !!error && (String(error.statusCode ?? "") === "404" || /not.?found/i.test(error.message ?? ""));
}

/** Removes objects from a bucket; true when they are gone (or were never there). */
async function removeObjects(bucket: string, paths: string[]): Promise<boolean> {
  if (paths.length === 0) return true;
  const { error } = await supabaseAdmin.storage.from(bucket).remove(paths);
  return !error || isNotFound(error);
}

/** The ids among `ids` that have an uploads row. */
async function uploadIdsThatExist(ids: string[]): Promise<Set<string>> {
  const found = new Set<string>();
  for (const part of chunks(ids)) {
    const { data, error } = await supabaseAdmin.from("uploads").select("id").in("id", part);
    if (error) throw dbFailure("uploads lookup", error);
    for (const r of (data ?? []) as { id: string }[]) found.add(r.id);
  }
  return found;
}

// ---- 1. Approvals not given within 7 days ----

type PendingRow = { id: string; team_id: string; user_id: string | null; group_id: string | null };
const PENDING_COLUMNS = "id, team_id, user_id, group_id";

/**
 * Deletes rows still pending_approval whose pending_since is more than 7 days old (or, with no
 * pending_since, whose created_at is), conditional on that still being true at delete time, and
 * writes one group_expired audit row per group (no caption or title text).
 */
async function expireApprovals(report: ApiCleanupReport): Promise<void> {
  const cutoff = ago(PENDING_APPROVAL_DAYS * DAY_MS);
  const pending = () => supabaseAdmin.from("scheduled_posts").select(PENDING_COLUMNS).eq("status", "pending_approval");
  const dated = await pending().lt("pending_since", cutoff).order("pending_since", { ascending: true }).limit(BATCH);
  if (dated.error) throw dbFailure("pending read", dated.error);
  const datedRows = (dated.data ?? []) as PendingRow[];
  let undatedRows: PendingRow[] = [];
  if (datedRows.length < BATCH) {
    const undated = await pending().is("pending_since", null).lt("created_at", cutoff).order("created_at", { ascending: true }).limit(BATCH - datedRows.length);
    if (undated.error) throw dbFailure("pending read", undated.error);
    undatedRows = (undated.data ?? []) as PendingRow[];
  }

  const deleted: PendingRow[] = [];
  const remove = async (rows: PendingRow[], undated: boolean) => {
    for (const part of chunks(rows.map((r) => r.id))) {
      let q = supabaseAdmin.from("scheduled_posts").delete().in("id", part).eq("status", "pending_approval");
      q = undated ? q.is("pending_since", null).lt("created_at", cutoff) : q.lt("pending_since", cutoff);
      const { data, error } = await q.select(PENDING_COLUMNS);
      if (error) throw dbFailure("pending delete", error);
      deleted.push(...((data ?? []) as PendingRow[]));
    }
  };
  await remove(datedRows, false);
  await remove(undatedRows, true);

  const groups = new Map<string, PendingRow[]>();
  for (const r of deleted) {
    const key = r.group_id ?? r.id;
    groups.set(key, [...(groups.get(key) ?? []), r]);
  }
  for (const [groupId, rows] of groups) {
    const users = new Set(rows.map((r) => r.user_id));
    await audit({
      teamId: rows[0].team_id,
      userId: users.size === 1 ? rows[0].user_id : null,
      actorKind: "system",
      action: "group_expired",
      targetType: "post_group",
      targetId: groupId,
      outcome: "ok",
      detail: `${rows.length} post${rows.length === 1 ? "" : "s"} not approved within ${PENDING_APPROVAL_DAYS} days`,
    });
  }
  report.posts_expired += deleted.length;
  report.groups_expired += groups.size;
}

// ---- 2. Upload tickets nobody finished ----

/**
 * Tickets still pending or uploaded 24 hours after creation can no longer be completed.
 * - uploaded, and its uploads row exists: a run wrote the row and died before marking the ticket.
 *   The file was already checked and is a real upload now, so the ticket is marked completed (it
 *   then follows the unused-upload rule) and its file is never deleted here.
 * - otherwise: marked expired; the sweep below removes its file.
 * An uploaded ticket is only touched once its claim is dead (older than 10 minutes).
 */
async function expireStaleTickets(report: ApiCleanupReport): Promise<void> {
  const cutoff = ago(TICKET_STALE_MS);
  const deadClaim = ago(DEAD_CLAIM_MS);
  const { data, error } = await supabaseAdmin
    .from("upload_tickets")
    .select("id, status")
    .in("status", ["pending", "uploaded"])
    .lt("created_at", cutoff)
    .order("created_at", { ascending: true })
    .limit(BATCH);
  if (error) throw dbFailure("stale ticket read", error);
  const tickets = (data ?? []) as { id: string; status: "pending" | "uploaded" }[];
  const uploaded = tickets.filter((t) => t.status === "uploaded").map((t) => t.id);
  const stored = await uploadIdsThatExist(uploaded);

  for (const ticketId of uploaded.filter((i) => stored.has(i))) {
    const done = await supabaseAdmin
      .from("upload_tickets")
      .update({ status: "completed", upload_id: ticketId, completed_at: new Date().toISOString() })
      .eq("id", ticketId)
      .eq("status", "uploaded")
      .lt("claimed_at", deadClaim)
      .select("id");
    if (done.error) throw dbFailure("ticket completion", done.error);
    report.tickets_completed += (done.data ?? []).length;
  }

  const expire = async (ids: string[], status: "pending" | "uploaded") => {
    for (const part of chunks(ids)) {
      let q = supabaseAdmin.from("upload_tickets").update({ status: "expired" }).in("id", part).eq("status", status).lt("created_at", cutoff);
      if (status === "uploaded") q = q.lt("claimed_at", deadClaim);
      const { data: changed, error: e } = await q.select("id");
      if (e) throw dbFailure("ticket expiry", e);
      report.tickets_expired += (changed ?? []).length;
    }
  };
  await expire(tickets.filter((t) => t.status === "pending").map((t) => t.id), "pending");
  await expire(uploaded.filter((i) => !stored.has(i)), "uploaded");
}

/**
 * Removes any file left behind by an expired ticket (unfinished, or its key was revoked) or a
 * failed one (the file was rejected), once its upload window has closed (24 hours after creation,
 * so no signed URL can put a file back). A ticket whose uploads row exists keeps its file.
 * completed_at, which these statuses never use otherwise, records the sweep so a ticket is swept once.
 */
async function sweepTickets(report: ApiCleanupReport): Promise<void> {
  const { data, error } = await supabaseAdmin
    .from("upload_tickets")
    .select("id, object_path")
    .in("status", ["expired", "failed"])
    .is("completed_at", null)
    .lt("created_at", ago(TICKET_STALE_MS))
    .order("created_at", { ascending: true })
    .limit(BATCH);
  if (error) throw dbFailure("sweep read", error);
  const tickets = (data ?? []) as { id: string; object_path: string }[];
  const bucket = getUploadsBucket();
  let failed = false;
  for (const part of chunks(tickets)) {
    const stored = await uploadIdsThatExist(part.map((t) => t.id));
    const paths = part.filter((t) => !stored.has(t.id) && t.object_path).map((t) => t.object_path);
    if (!(await removeObjects(bucket, paths))) {
      failed = true; // left unmarked: the next run tries again
      continue;
    }
    const marked = await supabaseAdmin
      .from("upload_tickets")
      .update({ completed_at: new Date().toISOString() })
      .in("id", part.map((t) => t.id))
      .in("status", ["expired", "failed"])
      .is("completed_at", null)
      .select("id");
    if (marked.error) throw dbFailure("sweep mark", marked.error);
    report.tickets_swept += (marked.data ?? []).length;
  }
  if (failed) throw new Error("sweep remove failed");
}

// ---- 3. API uploads that never got a post ----

type UploadRow = { id: string; bucket: string | null; file_path: string | null };

async function hasAnyPost(uploadId: string): Promise<boolean> {
  const { data, error } = await supabaseAdmin.from("scheduled_posts").select("id").eq("upload_id", uploadId).limit(1);
  if (error) throw dbFailure("post lookup", error);
  return (data ?? []).length > 0;
}

/**
 * An upload made through a ticket (uploads.id = the completed ticket's id) that still has its file
 * and has had no scheduled_posts row at all for 7 days after completion is deleted from storage.
 * Any row (draft, pending, scheduled, posting, processing, failed or posted) leaves it to the
 * existing rule. It is marked storage_deleted first (so no new post can use it) and checked again;
 * a post that appeared in between puts the mark back. Website uploads (no ticket) are never read.
 * Candidates: the 500 most recently completed tickets past the 7 days.
 */
async function deleteUnusedUploads(report: ApiCleanupReport): Promise<void> {
  const { data, error } = await supabaseAdmin
    .from("upload_tickets")
    .select("id, upload_id")
    .eq("status", "completed")
    .lt("completed_at", ago(UNUSED_UPLOAD_MS))
    .not("upload_id", "is", null)
    .order("completed_at", { ascending: false })
    .limit(BATCH);
  if (error) throw dbFailure("completed ticket read", error);
  const ids = ((data ?? []) as { id: string; upload_id: string | null }[]).filter((t) => t.upload_id === t.id).map((t) => t.id);

  let failed = false;
  for (const part of chunks(ids)) {
    const live = await supabaseAdmin.from("uploads").select("id, bucket, file_path").in("id", part).eq("storage_deleted", false);
    if (live.error) throw dbFailure("upload read", live.error);
    for (const upload of (live.data ?? []) as UploadRow[]) {
      try {
        if (!upload.file_path || (await hasAnyPost(upload.id))) continue;
        const mark = (deleted: boolean) =>
          supabaseAdmin.from("uploads").update({ storage_deleted: deleted }).eq("id", upload.id).eq("storage_deleted", !deleted).select("id");
        const marked = await mark(true);
        if (marked.error) throw dbFailure("upload mark", marked.error);
        if ((marked.data ?? []).length === 0) continue;
        if (await hasAnyPost(upload.id)) {
          if ((await mark(false)).error) failed = true;
          continue;
        }
        if (!(await removeObjects(upload.bucket?.trim() || getUploadsBucket(), [upload.file_path]))) {
          await mark(false); // the file is still there: try again next run
          failed = true;
          continue;
        }
        report.uploads_deleted += 1;
      } catch {
        failed = true;
      }
    }
  }
  if (failed) throw new Error("some unused uploads were not deleted");
}

// ---- 4. Housekeeping ----

async function pruneRate(report: ApiCleanupReport): Promise<void> {
  const { count, error } = await supabaseAdmin.from("api_rate_counters").delete({ count: "exact" }).lt("window_start", ago(RATE_WINDOW_KEEP_MS));
  if (error) throw dbFailure("rate prune", error);
  report.rate_rows_pruned += count ?? 0;
}

/** Keys older than 24 hours, and unfinished rows whose run was killed (as withIdempotency treats them). */
async function pruneIdempotency(report: ApiCleanupReport): Promise<void> {
  const old = await supabaseAdmin.from("api_idempotency").delete({ count: "exact" }).lt("created_at", ago(IDEMPOTENCY_TTL_MS));
  if (old.error) throw dbFailure("idempotency prune", old.error);
  const abandoned = await supabaseAdmin
    .from("api_idempotency")
    .delete({ count: "exact" })
    .is("status_code", null)
    .lt("created_at", ago(IDEMPOTENCY_ABANDONED_MS));
  if (abandoned.error) throw dbFailure("idempotency prune", abandoned.error);
  report.idempotency_rows_pruned += (old.count ?? 0) + (abandoned.count ?? 0);
}

async function pruneAudit(report: ApiCleanupReport): Promise<void> {
  const { count, error } = await supabaseAdmin.from("api_audit_log").delete({ count: "exact" }).lt("created_at", ago(AUDIT_KEEP_MS));
  if (error) throw dbFailure("audit prune", error);
  report.audit_rows_pruned += count ?? 0;
}

const STEPS: [Tag, (r: ApiCleanupReport) => Promise<void>][] = [
  ["expire_approvals", expireApprovals],
  ["stale_tickets", expireStaleTickets],
  ["sweep_tickets", sweepTickets],
  ["unused_uploads", deleteUnusedUploads],
  ["prune_rate", pruneRate],
  ["prune_idempotency", pruneIdempotency],
  ["prune_audit", pruneAudit],
];

/** Runs every step in order; never throws. */
export async function runApiCleanup(): Promise<ApiCleanupReport> {
  const report: ApiCleanupReport = {
    groups_expired: 0,
    posts_expired: 0,
    tickets_expired: 0,
    tickets_completed: 0,
    tickets_swept: 0,
    uploads_deleted: 0,
    rate_rows_pruned: 0,
    idempotency_rows_pruned: 0,
    audit_rows_pruned: 0,
    errors: [],
  };
  for (const [tag, step] of STEPS) {
    try {
      await step(report);
    } catch {
      report.errors.push(tag);
      console.error("[api-cleanup] step failed", tag);
    }
  }
  return report;
}
