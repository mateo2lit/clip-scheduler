// Nightly cleanup for the API (called by the refresh-tokens worker before its token refresh).
// Team-agnostic, idempotent, at most 500 candidates per step per run. Every write is conditional
// on the state it was read in, and every time comparison happens in the database. A failing step
// is logged with a short tag (no paths, ids or messages) and the next step still runs. After about
// 60 s no new step or batch starts (the token refresh still needs the rest of the route's 300 s);
// the report lists what was skipped or stopped early, and the next night carries on.
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { getUploadsBucket } from "@/lib/uploadsBucket";
import { pruneSignIn } from "@/lib/oauth/cleanup";
import { audit } from "./audit";
import { IDEMPOTENCY_ABANDONED_MS, IDEMPOTENCY_TTL_MS } from "./idempotency";
import { PENDING_APPROVAL_DAYS } from "./limits";

export type ApiCleanupReport = {
  groups_expired: number;
  posts_expired: number;
  tickets_expired: number;
  /** Stale tickets whose uploads row was already written (a run that crashed or let go before finishing). */
  tickets_completed: number;
  /** Expired or failed tickets whose leftover file was removed (or found to belong to an uploads row). */
  tickets_swept: number;
  uploads_deleted: number;
  rate_rows_pruned: number;
  idempotency_rows_pruned: number;
  audit_rows_pruned: number;
  /** Old sign-in requests, codes, tokens, connections and app registrations. */
  sign_in_rows_pruned: number;
  /** Tags of the steps that failed (in whole or for some items). */
  errors: string[];
  /** Tags of the steps not started because the time was up. */
  skipped: string[];
  /** Tags of the steps that stopped between batches because the time was up. */
  stopped_early: string[];
};

/** False once the run's time is up (and the step is then recorded as stopped early). */
type More = () => boolean;

type Tag = "expire_approvals" | "stale_tickets" | "sweep_tickets" | "unused_uploads" | "prune_rate" | "prune_idempotency" | "prune_audit" | "prune_sign_in";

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
/** A finished conversion or overlay-burn job keeps its source upload this long. */
const JOB_KEEP_MS = 7 * DAY_MS;
/** PostgREST's row cap for one select. */
const ROW_CAP = 1000;
const RATE_WINDOW_KEEP_MS = 2 * DAY_MS;
const AUDIT_KEEP_MS = 90 * DAY_MS;
/** No step or batch starts after this long. */
const CLEANUP_DEADLINE_MS = 60_000;

const ago = (ms: number) => new Date(Date.now() - ms).toISOString();

function chunks<T>(list: T[]): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < list.length; i += CHUNK) out.push(list.slice(i, i + CHUNK));
  return out;
}

function dbFailure(what: string, error: { code?: string }): Error {
  return new Error(`${what} failed: ${error.code ?? ""}`.trim());
}

/**
 * Storage's answer for an object that is not there. Anything else (a missing bucket, a permission
 * or network error) is a real failure. remove() normally reports no error at all for missing paths.
 */
function isObjectNotFound(error: { message?: string } | null): boolean {
  return !!error && /^object not found$/i.test((error.message ?? "").trim());
}

/** Removes objects from a bucket; true when they are gone (or were never there). */
async function removeObjects(bucket: string, paths: string[]): Promise<boolean> {
  if (paths.length === 0) return true;
  const { error } = await supabaseAdmin.storage.from(bucket).remove(paths);
  return !error || isObjectNotFound(error);
}

// Any filter added to a select builder (status, time) before the row limit.
type Narrow = (q: any) => any;

/**
 * The values among `ids` that appear in `table.column` (rows narrowed by `narrow`). One request per
 * 100 ids; when a request hits the row cap, the ids it did not show are asked one by one, so a
 * capped answer never makes a referenced id look unreferenced.
 */
async function idsReferenced(table: string, column: string, ids: string[], narrow: Narrow = (q) => q): Promise<Set<string>> {
  const found = new Set<string>();
  const read = async (values: string[], limit: number) => {
    const { data, error } = await narrow(supabaseAdmin.from(table).select(column).in(column, values)).limit(limit);
    if (error) throw dbFailure(`${table} lookup`, error);
    return (data ?? []) as Record<string, string>[];
  };
  for (const part of chunks(ids)) {
    const rows = await read(part, ROW_CAP);
    for (const r of rows) found.add(r[column]);
    if (rows.length < ROW_CAP) continue;
    for (const one of part.filter((v) => !found.has(v))) if ((await read([one], 1)).length > 0) found.add(one);
  }
  return found;
}

/** Ids of the uploads rows among `ids`. */
const uploadIdsThatExist = (ids: string[]) => idsReferenced("uploads", "id", ids);

/** Ids among `ids` that have any scheduled_posts row (any status). */
const uploadIdsWithPosts = (ids: string[]) => idsReferenced("scheduled_posts", "upload_id", ids);

/**
 * Ids among `ids` that a vertical conversion or an overlay burn uses as its source, unless that job
 * is finished (done or failed) and was last updated more than 7 days ago.
 */
async function uploadIdsInJobs(ids: string[]): Promise<Set<string>> {
  const recent = ago(JOB_KEEP_MS);
  const found = new Set<string>();
  const unfinishedOrRecent: Narrow[] = [(q) => q.not("status", "in", "(done,failed)"), (q) => q.gte("updated_at", recent)];
  for (const table of ["vertical_conversions", "overlay_burn_jobs"]) {
    for (const narrow of unfinishedOrRecent) {
      for (const id of await idsReferenced(table, "source_upload_id", ids, narrow)) found.add(id);
    }
  }
  return found;
}

/**
 * The owners (ids) among `items` whose file another live uploads row (a different id, not
 * storage_deleted) also points at. Matched on file_path alone, in any bucket: stricter than
 * bucket + path, and paths include the team folder. Fails closed past the row cap.
 */
async function sharedFiles(items: { id: string; path: string }[]): Promise<Set<string>> {
  const shared = new Set<string>();
  for (const part of chunks(items.filter((i) => i.path))) {
    const { data, error } = await supabaseAdmin
      .from("uploads")
      .select("id, file_path")
      .in("file_path", part.map((i) => i.path))
      .not("storage_deleted", "is", true)
      .limit(ROW_CAP);
    if (error) throw dbFailure("shared file lookup", error);
    const rows = (data ?? []) as { id: string; file_path: string }[];
    if (rows.length >= ROW_CAP) throw new Error("shared file lookup hit the row cap");
    for (const i of part) if (rows.some((r) => r.file_path === i.path && r.id !== i.id)) shared.add(i.id);
  }
  return shared;
}

// ---- 1. Approvals not given within 7 days ----

type PendingRow = { id: string; team_id: string; user_id: string | null; group_id: string | null };
const PENDING_COLUMNS = "id, team_id, user_id, group_id";

/**
 * Deletes rows still pending_approval whose pending_since is more than 7 days old (or, with no
 * pending_since, whose created_at is), conditional on that still being true at delete time, and
 * writes one group_expired audit row per group (no caption or title text).
 */
async function expireApprovals(report: ApiCleanupReport, more: More): Promise<void> {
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
      if (!more()) return;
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
 * - its uploads row exists: a run wrote the row and then died (uploaded) or let its claim go
 *   (pending) before marking the ticket. The file was already checked and is a real upload now, so
 *   the ticket is marked completed (it then follows the unused-upload rule) and its file is kept.
 * - otherwise: marked expired; the sweep below removes its file.
 * An uploaded ticket is only touched once its claim is dead (older than 10 minutes). Every update
 * is conditional on the status that was read.
 */
async function expireStaleTickets(report: ApiCleanupReport, more: More): Promise<void> {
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
  const stored = await uploadIdsThatExist(tickets.map((t) => t.id));

  for (const t of tickets.filter((x) => stored.has(x.id))) {
    if (!more()) return;
    let q = supabaseAdmin
      .from("upload_tickets")
      .update({ status: "completed", upload_id: t.id, completed_at: new Date().toISOString() })
      .eq("id", t.id)
      .eq("status", t.status);
    if (t.status === "uploaded") q = q.lt("claimed_at", deadClaim);
    const done = await q.select("id");
    if (done.error) throw dbFailure("ticket completion", done.error);
    report.tickets_completed += (done.data ?? []).length;
  }

  const expire = async (ids: string[], status: "pending" | "uploaded") => {
    for (const part of chunks(ids)) {
      if (!more()) return;
      let q = supabaseAdmin.from("upload_tickets").update({ status: "expired" }).in("id", part).eq("status", status).lt("created_at", cutoff);
      if (status === "uploaded") q = q.lt("claimed_at", deadClaim);
      const { data: changed, error: e } = await q.select("id");
      if (e) throw dbFailure("ticket expiry", e);
      report.tickets_expired += (changed ?? []).length;
    }
  };
  const unstored = tickets.filter((t) => !stored.has(t.id));
  await expire(unstored.filter((t) => t.status === "pending").map((t) => t.id), "pending");
  await expire(unstored.filter((t) => t.status === "uploaded").map((t) => t.id), "uploaded");
}

/**
 * Removes any file left behind by an expired ticket (unfinished, or its key was revoked) or a
 * failed one (the file was rejected), once its upload window has closed (24 hours after creation,
 * so no signed URL can put a file back). A ticket whose uploads row exists, or whose file another
 * live uploads row points at, keeps its file (and is still marked swept).
 * completed_at, which these statuses never use otherwise, records the sweep so a ticket is swept once.
 */
async function sweepTickets(report: ApiCleanupReport, more: More): Promise<void> {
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
    if (!more()) break;
    const stored = await uploadIdsThatExist(part.map((t) => t.id));
    const candidates = part.filter((t) => !stored.has(t.id) && t.object_path);
    const shared = await sharedFiles(candidates.map((t) => ({ id: t.id, path: t.object_path })));
    const paths = candidates.filter((t) => !shared.has(t.id)).map((t) => t.object_path);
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

/**
 * An upload made through a ticket (uploads.id = the completed ticket's id) that still has its file
 * and has had no scheduled_posts row at all for 7 days after completion is deleted from storage.
 * Any row (draft, pending, scheduled, posting, processing, failed or posted) leaves it to the
 * existing rule; so does a vertical conversion or overlay burn using it (unless finished more than
 * 7 days ago), or another live uploads row on the same file. It is marked storage_deleted first (so
 * no new post can use it) and checked again; a post or job that appeared in between, a failed
 * removal, or any error after the mark puts the mark back. Website uploads are never read.
 * Candidates: the 500 most recently completed tickets past the 7 days.
 */
async function deleteUnusedUploads(report: ApiCleanupReport, more: More): Promise<void> {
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
    if (!more()) break;
    const live = await supabaseAdmin.from("uploads").select("id, bucket, file_path").in("id", part).eq("storage_deleted", false);
    if (live.error) throw dbFailure("upload read", live.error);
    const uploads = ((live.data ?? []) as UploadRow[]).filter((u) => u.file_path);
    const liveIds = uploads.map((u) => u.id);
    const [posted, busy, shared] = await Promise.all([
      uploadIdsWithPosts(liveIds),
      uploadIdsInJobs(liveIds),
      sharedFiles(uploads.map((u) => ({ id: u.id, path: u.file_path! }))),
    ]);
    for (const upload of uploads.filter((u) => !posted.has(u.id) && !busy.has(u.id) && !shared.has(u.id))) {
      if (!more()) break;
      const mark = (deleted: boolean) =>
        supabaseAdmin.from("uploads").update({ storage_deleted: deleted }).eq("id", upload.id).eq("storage_deleted", !deleted).select("id");
      let marked = false;
      try {
        const m = await mark(true);
        if (m.error) throw dbFailure("upload mark", m.error);
        if ((m.data ?? []).length === 0) continue;
        marked = true;
        const [postsNow, jobsNow] = await Promise.all([uploadIdsWithPosts([upload.id]), uploadIdsInJobs([upload.id])]);
        if (postsNow.size > 0 || jobsNow.size > 0) {
          const undo = await mark(false);
          if (undo.error) throw dbFailure("upload unmark", undo.error);
          marked = false;
          continue;
        }
        if (!(await removeObjects(upload.bucket?.trim() || getUploadsBucket(), [upload.file_path!]))) {
          throw new Error("upload remove failed"); // the file is still there: unmarked below, tried again next run
        }
        marked = false;
        report.uploads_deleted += 1;
      } catch {
        failed = true;
        if (marked) {
          try {
            const undo = await mark(false);
            if (undo.error) console.error("[api-cleanup] unmark failed", undo.error.code ?? "");
          } catch {
            console.error("[api-cleanup] unmark failed");
          }
        }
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
  const { count, error } = await supabaseAdmin.from("api_audit_log").delete({ count: "exact" }).lt("created_at", ago(AUDIT_KEEP_MS)).neq("action", "ai_consent"); // proof of consent stays
  if (error) throw dbFailure("audit prune", error);
  report.audit_rows_pruned += count ?? 0;
}

const STEPS: [Tag, (r: ApiCleanupReport, more: More) => Promise<void>][] = [
  ["expire_approvals", expireApprovals],
  ["stale_tickets", expireStaleTickets],
  ["sweep_tickets", sweepTickets],
  ["unused_uploads", deleteUnusedUploads],
  ["prune_rate", pruneRate],
  ["prune_idempotency", pruneIdempotency],
  ["prune_audit", pruneAudit],
  ["prune_sign_in", async (report) => { report.sign_in_rows_pruned += await pruneSignIn(); }],
];

/**
 * Runs every step in order until `deadlineMs` has passed (then the rest are skipped); never throws.
 * `now` is the clock (tests).
 */
export async function runApiCleanup(
  { deadlineMs = CLEANUP_DEADLINE_MS, now = Date.now }: { deadlineMs?: number; now?: () => number } = {},
): Promise<ApiCleanupReport> {
  const deadline = now() + deadlineMs;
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
    sign_in_rows_pruned: 0,
    errors: [],
    skipped: [],
    stopped_early: [],
  };
  for (const [tag, step] of STEPS) {
    if (now() >= deadline) {
      report.skipped.push(tag);
      continue;
    }
    const more: More = () => {
      if (now() < deadline) return true;
      if (!report.stopped_early.includes(tag)) report.stopped_early.push(tag);
      return false;
    };
    try {
      await step(report, more);
    } catch {
      report.errors.push(tag);
      console.error("[api-cleanup] step failed", tag);
    }
  }
  return report;
}
