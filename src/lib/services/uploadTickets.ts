// Upload tickets: how a video gets into Clip Dash through the API. Video bytes never pass through
// this server: a ticket hands out a Supabase Storage signed upload URL for a path the server
// chooses (`${teamId}/api/${ticketId}.${ext}`; the ticket id becomes the uploads.id). The drop link
// token is a bearer credential: only its SHA-256 hash is stored, and neither the token, its hash,
// a signed URL nor a file path is ever logged or audited.
import { createHash, randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { getUploadsBucket } from "@/lib/uploadsBucket";
import { apiError, isApiError } from "@/lib/apiV1/errors";
import { keysetPage } from "@/lib/apiV1/cursor";
import { isUuid } from "@/lib/apiV1/parse";
import { isApiEnabledForTeam } from "@/lib/apiV1/rollout";
import { VIDEO_CONTENT_TYPES, VIDEO_EXTENSIONS, type CreateUploadInput, type ListUploadsQuery } from "@/lib/apiV1/schemas";
import type { DropSession, Page, UploadTicketCreated, UploadView } from "@/lib/apiV1/responses";
import { dropUrl, v1Url } from "@/lib/apiV1/urls";
import { signInEnabled } from "@/lib/oauth/config";
import { liveConnection } from "@/lib/oauth/connections";
import { actorKey, checkKeyStanding, requireMode, type Actor, type KeyStandingInput, type RequestMeta } from "@/lib/auth/actor";
import { audit, auditEntryFor, type AuditEntry } from "./audit";
import { MAX_UPLOAD_BYTES, UPLOAD_TICKET_TTL_SECONDS, enforce, rateLimit, storageUsage } from "./limits";
import { probeMp4, sniffContainer, type FetchRange, type ProbeResult } from "./videoProbe";

export type TicketRow = {
  id: string;
  team_id: string;
  user_id: string;
  actor: string;
  object_path: string;
  filename: string;
  declared_size: number;
  content_type: string;
  status: UploadView["status"];
  failure_reason: string | null;
  upload_id: string | null;
  expires_at: string;
  claimed_at: string | null;
  /** completed: when it finished. expired/failed: when the nightly cleanup swept its leftover file (null = not yet). */
  completed_at: string | null;
  created_at: string;
};

export type UploadRow = {
  id: string;
  team_id: string;
  user_id: string;
  file_path: string;
  file_size: number | null;
  storage_deleted: boolean | null;
  render_status: string | null;
  render_started_at?: string | null;
  duration_seconds: number | string | null;
  width: number | null;
  height: number | null;
  created_at: string;
};

// Never human_token_hash: lookups filter on it, nothing reads it back except the drop lookup.
const TICKET_COLUMNS =
  "id, team_id, user_id, actor, object_path, filename, declared_size, content_type, status, failure_reason, upload_id, expires_at, claimed_at, completed_at, created_at";
const UPLOAD_COLUMNS = "id, team_id, user_id, file_path, file_size, storage_deleted, render_status, render_started_at, duration_seconds, width, height, created_at";

const DAY_MS = 86_400_000;
const GB = 1024 ** 3;
/** Completion is accepted this long after creation; expires_at (2 h) is only the deadline to start. */
const COMPLETE_WINDOW_MS = DAY_MS;
/** drop_link_expired, with the upload window its message names. */
const dropLinkExpired = () => apiError("drop_link_expired", { hours: UPLOAD_TICKET_TTL_SECONDS / 3600 });

const toIso = (t: string | null) => (t && !Number.isNaN(Date.parse(t)) ? new Date(t).toISOString() : t);
/** A numeric column as a number (PostgREST may send numerics as strings), or null. */
export const numOrNull = (v: unknown): number | null => (v === null || v === undefined || v === "" || !Number.isFinite(Number(v)) ? null : Number(v));
const oneDecimal = (bytes: number) => Math.round((bytes / GB) * 10) / 10;

/**
 * What the API shows for an upload: a ticket (with or without its finished upload) or a website
 * upload (no ticket, always "completed"). Usable = the uploads row exists, its file is still in
 * storage and it is not being rendered.
 */
export function uploadView(ticket: TicketRow | null, upload: UploadRow | null): UploadView {
  if (!ticket && !upload) throw new Error("uploadView needs a ticket or an upload");
  let status: UploadView["status"] = upload ? "completed" : ticket!.status;
  // A ticket nobody finished within its completion window is expired even before the nightly cleanup marks it.
  if (!upload && status === "pending" && Date.parse(ticket!.created_at) < Date.now() - COMPLETE_WINDOW_MS) status = "expired";
  return {
    id: upload?.id ?? ticket!.id,
    status,
    usable: !!upload && !upload.storage_deleted && !upload.render_status,
    filename: ticket?.filename ?? upload!.file_path.split("/").pop() ?? "",
    size_bytes: numOrNull(upload?.file_size ?? ticket?.declared_size),
    content_type: ticket?.content_type ?? null,
    duration_seconds: numOrNull(upload?.duration_seconds),
    width: numOrNull(upload?.width),
    height: numOrNull(upload?.height),
    error: ticket?.failure_reason ?? null,
    expires_at: ticket && !upload && status !== "completed" ? toIso(ticket.expires_at) : null,
    created_at: toIso(upload?.created_at ?? ticket!.created_at)!,
  };
}

function extensionOf(filename: string): string | null {
  const dot = filename.lastIndexOf(".");
  return dot > 0 ? filename.slice(dot + 1).toLowerCase() : null;
}

const curlFilename = (name: string) => name.replace(/[^A-Za-z0-9._ -]/g, "_");

function resumableEndpoint(signedUrl: string): string {
  const base = (process.env.NEXT_PUBLIC_SUPABASE_URL || new URL(signedUrl).origin).replace(/\/+$/, "");
  return `${base}/storage/v1/upload/resumable/sign`;
}

/**
 * Checks, in order: key mode, the upload_tickets rate limit, file type, size, storage (files in
 * storage + open tickets' declared sizes + this one), then signs an upload URL and stores the ticket.
 */
export async function createUploadTicket(actor: Actor, input: CreateUploadInput): Promise<UploadTicketCreated> {
  requireMode(actor, "create uploads");
  enforce(await rateLimit(actorKey(actor), "upload_tickets"), "upload_tickets");

  const ext = extensionOf(input.filename);
  const contentType = input.content_type.trim().toLowerCase();
  if (!ext || !(VIDEO_EXTENSIONS as readonly string[]).includes(ext) || !(VIDEO_CONTENT_TYPES as readonly string[]).includes(contentType)) {
    throw apiError("unsupported_file_type");
  }
  if (input.size_bytes > MAX_UPLOAD_BYTES) throw apiError("upload_too_large", { size_mb: Math.round(input.size_bytes / 1_048_576), max_mb: MAX_UPLOAD_BYTES / 1_048_576 });

  const storage = await storageUsage(actor.teamId, actor.plan);
  const inUse = storage.used_bytes + storage.reserved_bytes;
  if (inUse + input.size_bytes > storage.limit_bytes) {
    throw apiError("storage_limit_reached", { limit_gb: oneDecimal(storage.limit_bytes), used_gb: oneDecimal(inUse) });
  }

  const id = randomUUID();
  const token = randomBytes(32).toString("base64url");
  const bucket = getUploadsBucket();
  const objectPath = `${actor.teamId}/api/${id}.${ext}`;

  const signed = await supabaseAdmin.storage.from(bucket).createSignedUploadUrl(objectPath);
  if (signed.error || !signed.data) throw new Error("signed upload url failed");

  const { data: row, error } = await supabaseAdmin
    .from("upload_tickets")
    .insert({
      id,
      team_id: actor.teamId,
      user_id: actor.userId,
      actor: actorKey(actor),
      object_path: objectPath,
      filename: input.filename,
      declared_size: input.size_bytes,
      content_type: contentType,
      status: "pending",
      human_token_hash: createHash("sha256").update(token).digest("hex"),
      expires_at: new Date(Date.now() + UPLOAD_TICKET_TTL_SECONDS * 1000).toISOString(),
    })
    .select(TICKET_COLUMNS)
    .single<TicketRow>();
  if (error || !row) throw new Error(`upload ticket insert failed: ${error?.code ?? ""}`.trim());

  await audit(auditEntryFor(actor, "upload_ticket_created", "ok", { type: "upload", id }));

  const putHeaders = { "Content-Type": contentType };
  return {
    ...uploadView(row, null),
    put: { url: signed.data.signedUrl, method: "PUT", headers: putHeaders },
    // -T streams the file from disk (and sends a PUT); --data-binary @file would load it into memory.
    curl: `curl -T "${curlFilename(input.filename)}" -H "Content-Type: ${contentType}" "${signed.data.signedUrl}"`,
    resumable: {
      endpoint: resumableEndpoint(signed.data.signedUrl),
      headers: { "x-signature": signed.data.token },
      metadata: { bucketName: bucket, objectName: objectPath, contentType },
    },
    browser_upload_url: dropUrl(token),
    complete_url: v1Url(`/uploads/${id}/complete`),
  };
}

export async function loadTicket(teamId: string, id: string): Promise<TicketRow | null> {
  const { data, error } = await supabaseAdmin.from("upload_tickets").select(TICKET_COLUMNS).eq("id", id).eq("team_id", teamId).maybeSingle<TicketRow>();
  if (error) throw new Error(`upload ticket lookup failed: ${error.code ?? ""}`.trim());
  return data;
}

export async function loadUpload(teamId: string, id: string): Promise<UploadRow | null> {
  const { data, error } = await supabaseAdmin.from("uploads").select(UPLOAD_COLUMNS).eq("id", id).eq("team_id", teamId).maybeSingle<UploadRow>();
  if (error) throw new Error(`upload lookup failed: ${error.code ?? ""}`.trim());
  return data;
}

/** A ticket or upload of the actor's team (any member's); upload_not_found otherwise. */
export async function getUpload(actor: Actor, id: string): Promise<UploadView> {
  if (!isUuid(id)) throw apiError("upload_not_found", { upload_id: id });
  const [ticket, upload] = await Promise.all([loadTicket(actor.teamId, id), loadUpload(actor.teamId, id)]);
  if (!ticket && !upload) throw apiError("upload_not_found", { upload_id: id });
  return uploadView(ticket, upload);
}

/** The team's usable uploads (file still in storage, not rendering), newest first. */
export async function listUploads(actor: Actor, query: ListUploadsQuery): Promise<Page<UploadView, "uploads">> {
  const base = () =>
    supabaseAdmin.from("uploads").select(UPLOAD_COLUMNS).eq("team_id", actor.teamId).eq("storage_deleted", false).is("render_status", null);
  const { rows, next_cursor } = await keysetPage<UploadRow>(base, { limit: query.limit ?? 25, cursor: query.cursor ?? null });

  const tickets = new Map<string, TicketRow>();
  if (rows.length > 0) {
    const { data, error } = await supabaseAdmin
      .from("upload_tickets")
      .select(TICKET_COLUMNS)
      .eq("team_id", actor.teamId)
      .in("id", rows.map((r) => r.id));
    if (error) throw new Error(`upload ticket lookup failed: ${error.code ?? ""}`.trim());
    for (const t of (data ?? []) as TicketRow[]) tickets.set(t.id, t);
  }
  return { uploads: rows.map((r) => uploadView(tickets.get(r.id) ?? null, r)), next_cursor };
}

// ---- Completing an upload (API and drop page) ----

const HEAD_BYTES = 64;
const SIGNED_READ_SECONDS = 60;
const RANGE_READ_TIMEOUT_MS = 10_000;
const SIZE_TOLERANCE = 1.05;
const REJECTED_FALLBACK = "it could not be verified as a video";
const NO_PROBE: ProbeResult = { duration_seconds: null, width: null, height: null };

/** How one caller finishes a ticket: whose storage allowance applies, how expiry reads, how it is audited. */
type Finisher = {
  plan: string | null;
  expiredCode: "ticket_expired" | "drop_link_expired";
  entry: (action: "upload_completed" | "upload_rejected", outcome: "ok" | "denied", detail: string | null) => AuditEntry;
};

/** The most bytes a ticket's file may have: the declared size + 5 %, never above 1 GB. */
const maxBytes = (t: TicketRow) => Math.min(Math.floor(Number(t.declared_size) * SIZE_TOLERANCE), MAX_UPLOAD_BYTES);

/**
 * Reads bytes start..end (inclusive) through a signed URL. Only a 206 partial response whose
 * declared length (Content-Length, Content-Range) fits the request is accepted, and the body is read
 * up to that many bytes at most, so a server that ignores or stretches Range can never make this
 * buffer a whole video. `signal` comes from probeMp4; a standalone read gets its own timeout.
 */
export function rangeReader(url: string): FetchRange {
  return async (start, end, signal) => {
    const asked = end - start + 1;
    const res = await fetch(url, { headers: { Range: `bytes=${start}-${end}` }, signal: signal ?? AbortSignal.timeout(RANGE_READ_TIMEOUT_MS) });
    const refuse = async (why: string): Promise<never> => {
      await res.body?.cancel().catch(() => undefined);
      throw new Error(why);
    };
    if (res.status !== 206) return refuse(`range read refused (${res.status})`);
    const length = Number(res.headers.get("content-length") ?? NaN);
    const span = /^bytes (\d+)-(\d+)\//.exec(res.headers.get("content-range") ?? "");
    if ((Number.isFinite(length) && length > asked) || (span && (Number(span[1]) !== start || Number(span[2]) - start + 1 > asked))) {
      return refuse("range read returned more than asked");
    }
    return readAtMost(res, asked);
  };
}

/** The response body, refusing (and cancelling) it as soon as it passes `max` bytes. */
async function readAtMost(res: Response, max: number): Promise<Uint8Array> {
  const reader = res.body?.getReader();
  if (!reader) return new Uint8Array(0);
  const out = new Uint8Array(max);
  let n = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return out.slice(0, n);
    if (n + value.length > max) {
      await reader.cancel().catch(() => undefined);
      throw new Error("range read returned more than asked");
    }
    out.set(value, n);
    n += value.length;
  }
}

/** The final answer for a completed or failed ticket; null while it can still be completed. */
async function settledView(ticket: TicketRow): Promise<UploadView | null> {
  if (ticket.status === "completed") return uploadView(ticket, await loadUpload(ticket.team_id, ticket.id));
  if (ticket.status === "failed") throw apiError("upload_rejected", { reason: ticket.failure_reason || REJECTED_FALLBACK });
  return null;
}

/** Another run holds (or finished) the ticket: its answer if it has one, else try again shortly. */
async function answerForOtherRun(ticket: TicketRow): Promise<UploadView> {
  const current = await loadTicket(ticket.team_id, ticket.id);
  const view = current ? await settledView(current) : null;
  if (view) return view;
  throw apiError("upload_completing");
}

/**
 * Updates the ticket only while this run still holds its claim (status uploaded, claimed_at as the
 * claim returned it, passed through unchanged). True when a row changed.
 */
async function updateOwnClaim(claim: TicketRow, values: Record<string, unknown>): Promise<boolean> {
  const { data, error } = await supabaseAdmin
    .from("upload_tickets")
    .update(values)
    .eq("id", claim.id)
    .eq("status", "uploaded")
    .eq("claimed_at", claim.claimed_at!)
    .select("id");
  if (error) throw new Error(`upload ticket update failed: ${error.code ?? ""}`.trim());
  return (data ?? []).length > 0;
}

/** Hands this run's claim back so the next call can retry. Never throws. */
async function releaseClaim(claim: TicketRow): Promise<void> {
  try {
    await updateOwnClaim(claim, { status: "pending" });
  } catch {
    console.error("[api] upload ticket release failed");
  }
}

/**
 * Fails the ticket for good, then (only if that changed the row, i.e. this run still held the
 * claim) deletes the object, audits, and throws upload_rejected. A run that lost its claim deletes
 * nothing and answers as for a concurrent call.
 */
async function rejectTicket(claim: TicketRow, reason: string, f: Finisher): Promise<UploadView> {
  if (!(await updateOwnClaim(claim, { status: "failed", failure_reason: reason }))) return answerForOtherRun(claim);
  const removed = await supabaseAdmin.storage.from(getUploadsBucket()).remove([claim.object_path]);
  if (removed.error) console.error("[api] rejected upload could not be deleted");
  await audit(f.entry("upload_rejected", "denied", reason));
  throw apiError("upload_rejected", { reason });
}

async function markCompleted(claim: TicketRow, f: Finisher): Promise<UploadView> {
  if (!(await updateOwnClaim(claim, { status: "completed", upload_id: claim.id, completed_at: new Date().toISOString() }))) {
    return answerForOtherRun(claim);
  }
  await audit(f.entry("upload_completed", "ok", null));
  const [after, upload] = await Promise.all([loadTicket(claim.team_id, claim.id), loadUpload(claim.team_id, claim.id)]);
  return uploadView(after ?? claim, upload);
}

/** Checks the stored object of a claimed ticket and writes its uploads row. */
async function verifyAndStore(claim: TicketRow, f: Finisher): Promise<UploadView> {
  // A previous run that crashed after writing the uploads row already checked everything.
  if (await loadUpload(claim.team_id, claim.id)) return markCompleted(claim, f);

  const bucket = supabaseAdmin.storage.from(getUploadsBucket());
  const info = await bucket.info(claim.object_path);
  if (info.error || !info.data) throw apiError("upload_missing_file");
  const size = Number(info.data.size);
  if (!Number.isSafeInteger(size) || size < 0) throw new Error("stored object has no size");

  const declared = Number(claim.declared_size);
  if (size === 0) return rejectTicket(claim, "it is empty", f);
  if (size > Math.floor(declared * SIZE_TOLERANCE)) return rejectTicket(claim, `it is ${size} bytes, more than the ${declared} bytes declared`, f);
  if (size > MAX_UPLOAD_BYTES) return rejectTicket(claim, "it is larger than 1 GB", f);

  const signedRead = await bucket.createSignedUrl(claim.object_path, SIGNED_READ_SECONDS);
  if (signedRead.error || !signedRead.data) throw new Error("signed read url failed");
  const read = rangeReader(signedRead.data.signedUrl);
  const kind = sniffContainer(await read(0, Math.min(HEAD_BYTES, size) - 1));
  if (!kind) return rejectTicket(claim, "it is not an MP4, MOV, M4V or WebM video", f);
  const ext = extensionOf(claim.object_path) ?? "";
  if (kind !== (ext === "webm" ? "webm" : "mp4")) {
    return rejectTicket(claim, `the file name ends in .${ext} but the content is ${kind === "webm" ? "a WebM" : "an MP4/MOV"} video`, f);
  }

  // The real size replaces this ticket's reservation (it is "uploaded", so counted); other open tickets keep theirs.
  const storage = await storageUsage(claim.team_id, f.plan);
  const reservedByOthers = Math.max(storage.reserved_bytes - declared, 0);
  if (storage.used_bytes + reservedByOthers + size > storage.limit_bytes) {
    return rejectTicket(claim, "it would take the workspace over its storage limit", f);
  }

  const probe = kind === "mp4" ? await probeMp4(size, read) : NO_PROBE;
  const int = (n: number | null) => (n === null ? null : Math.round(n));
  const { error } = await supabaseAdmin.from("uploads").insert({
    id: claim.id,
    user_id: claim.user_id,
    team_id: claim.team_id,
    bucket: getUploadsBucket(),
    file_path: claim.object_path,
    file_size: size,
    storage_deleted: false,
    render_status: null,
    duration_seconds: probe.duration_seconds,
    width: int(probe.width),
    height: int(probe.height),
  });
  // 23505: a run that took over a stale claim already wrote it.
  if (error && error.code !== "23505") throw new Error(`upload insert failed: ${error.code ?? ""}`.trim());
  return markCompleted(claim, f);
}

/**
 * Shared by completeUpload and completeDropUpload: completed → the same upload; failed → the
 * stored reason; past the 24-hour window → expired. Otherwise claims the ticket atomically
 * (upload_ticket_claim), verifies the object and creates the uploads row with the ticket's id.
 * Every later ticket update is conditional on this run's claim.
 */
async function finishTicket(ticket: TicketRow, f: Finisher): Promise<UploadView> {
  const settled = await settledView(ticket);
  if (settled) return settled;
  if (ticket.status === "expired" || !(Date.parse(ticket.created_at) >= Date.now() - COMPLETE_WINDOW_MS)) throw f.expiredCode === "drop_link_expired" ? dropLinkExpired() : apiError(f.expiredCode);

  const { data, error } = await supabaseAdmin.rpc("upload_ticket_claim", { p_ticket_id: ticket.id });
  if (error) throw new Error(`upload ticket claim failed: ${error.code ?? ""}`.trim());
  const claim = (Array.isArray(data) ? data[0] : data) as TicketRow | null | undefined;
  if (!claim) return answerForOtherRun(ticket);
  if (!claim.claimed_at) throw new Error("upload ticket claim returned no claimed_at");

  try {
    return await verifyAndStore(claim, f);
  } catch (err) {
    // A rejected ticket stays failed; anything else frees this run's claim for the next call.
    if (!(isApiError(err) && err.code === "upload_rejected")) await releaseClaim(claim);
    throw err;
  }
}

/** POST /api/v1/uploads/{id}/complete. A website upload (no ticket) is already complete: its view. */
export async function completeUpload(actor: Actor, id: string): Promise<UploadView> {
  requireMode(actor, "complete uploads");
  if (!isUuid(id)) throw apiError("upload_not_found", { upload_id: id });
  const ticket = await loadTicket(actor.teamId, id);
  if (!ticket) {
    const upload = await loadUpload(actor.teamId, id);
    if (upload) return uploadView(null, upload);
    throw apiError("upload_not_found", { upload_id: id });
  }
  return finishTicket(ticket, {
    plan: actor.plan,
    expiredCode: "ticket_expired",
    entry: (action, outcome, detail) => auditEntryFor(actor, action, outcome, { type: "upload", id }, detail),
  });
}

// ---- Drop page (no login; the link's token is the credential) ----

const DROP_TOKEN_FORMAT = /^[A-Za-z0-9_-]{43}$/;

/** Who made the ticket, for the activity log: an API key, or a connected AI app. */
type DropMaker = Pick<AuditEntry, "actorKind" | "keyId" | "clientId" | "connectionId">;
type DropContext = { ticket: TicketRow; maker: DropMaker; team: { name: string | null; plan: string | null } };

/** The token from `Authorization: Drop <token>`; drop_link_invalid when missing. */
export function dropTokenFrom(req: Request): string {
  const match = /^Drop\s+(\S+)$/i.exec((req.headers.get("authorization") ?? "").trim());
  if (!match) throw apiError("drop_link_invalid");
  return match[1];
}

function sameHash(a: string, b: string): boolean {
  const x = Buffer.from(a, "hex");
  const y = Buffer.from(b, "hex");
  return x.length === y.length && x.length > 0 && timingSafeEqual(x, y);
}

/**
 * A drop link lives only as long as its key could still act: the key that created the ticket must
 * pass checkKeyStanding (not revoked or expired, its user still in the team, access active). Every
 * refusal reads as the same drop_link_expired, so a link-holder learns nothing about the workspace.
 * A ticket made by a connected AI app lives as long as its connection, in the same way. No audit row:
 * the drop rate limits already bound these requests. Returns who made it and the team (name, plan).
 */
async function liveDropKey(ticket: TicketRow): Promise<Omit<DropContext, "ticket">> {
  const [kind, keyId = ""] = ticket.actor.split(":");
  if (!isUuid(keyId)) throw dropLinkExpired();
  if (kind === "oauth" && signInEnabled()) {
    const connection = await liveConnection(keyId);
    if (!connection || connection.team_id !== ticket.team_id || connection.user_id !== ticket.user_id) throw dropLinkExpired();
    const standing = await checkKeyStanding(connection);
    if (!standing.ok) throw dropLinkExpired();
    return { maker: { actorKind: "oauth", clientId: connection.client_id, connectionId: keyId }, team: standing.team };
  }
  if (kind !== "key") throw dropLinkExpired();
  const { data: key, error } = await supabaseAdmin
    .from("api_keys")
    .select("team_id, user_id, expires_at, revoked_at")
    .eq("id", keyId)
    .maybeSingle<KeyStandingInput>();
  if (error) throw new Error(`drop link key lookup failed: ${error.code ?? ""}`.trim());
  if (!key || key.team_id !== ticket.team_id || key.user_id !== ticket.user_id) throw dropLinkExpired();
  const standing = await checkKeyStanding(key);
  if (!standing.ok) throw dropLinkExpired();
  return { maker: { actorKind: "api_key", keyId }, team: standing.team };
}

/**
 * The ticket behind a drop token. Per-IP limit first (so guessing is throttled even for unknown
 * tokens), then the lookup by hash, the team's API access, the key's standing, and the per-ticket
 * limit. Unknown and malformed tokens get the same drop_link_invalid.
 */
async function lookupDropTicket(token: string, meta: RequestMeta): Promise<DropContext> {
  if (meta.ip) enforce(await rateLimit(`ip:${meta.ip}`, "drop_ip"), "drop_ip");
  if (!DROP_TOKEN_FORMAT.test(token)) throw apiError("drop_link_invalid");
  const hash = createHash("sha256").update(token).digest("hex");
  const { data, error } = await supabaseAdmin
    .from("upload_tickets")
    .select(`${TICKET_COLUMNS}, human_token_hash`)
    .eq("human_token_hash", hash)
    .maybeSingle<TicketRow & { human_token_hash: string }>();
  if (error) throw new Error(`drop link lookup failed: ${error.code ?? ""}`.trim());
  if (!data || !sameHash(data.human_token_hash, hash)) throw apiError("drop_link_invalid");
  const { human_token_hash: _hash, ...ticket } = data;
  if (!isApiEnabledForTeam(ticket.team_id)) throw apiError("api_access_disabled");
  const live = await liveDropKey(ticket);
  enforce(await rateLimit(`drop:${ticket.id}`, "drop_ticket"), "drop_ticket");
  return { ticket, ...live };
}

/** Audited as the ticket's key, marked as coming from the drop page. */
function dropAuditEntry({ ticket, maker }: DropContext, meta: RequestMeta): Finisher["entry"] {
  return (action, outcome, detail) => ({
    teamId: ticket.team_id,
    userId: ticket.user_id,
    ...maker,
    action,
    targetType: "upload",
    targetId: ticket.id,
    outcome,
    detail: detail ? `drop_page: ${detail}` : "drop_page",
    ip: meta.ip,
    userAgent: meta.userAgent,
    channel: meta.channel ?? null,
  });
}

/** POST /api/drop/session: what the drop page needs, with a fresh signed upload URL unless the file is already there. */
export async function openDropSession(token: string, meta: RequestMeta): Promise<DropSession> {
  const { ticket, team } = await lookupDropTicket(token, meta);
  if (ticket.status === "completed") throw apiError("drop_link_used");
  if (ticket.status === "failed") throw apiError("upload_rejected", { reason: ticket.failure_reason || REJECTED_FALLBACK });
  if (ticket.status === "expired" || !(Date.parse(ticket.expires_at) > Date.now())) throw dropLinkExpired();

  const bucket = supabaseAdmin.storage.from(getUploadsBucket());
  const existing = await bucket.info(ticket.object_path);
  let upload: DropSession["upload"] = null;
  if (existing.error || !existing.data) {
    const signed = await bucket.createSignedUploadUrl(ticket.object_path);
    if (signed.error || !signed.data) throw new Error("signed upload url failed");
    upload = { url: signed.data.signedUrl, method: "PUT", headers: { "Content-Type": ticket.content_type } };
  }
  return {
    ticket_id: ticket.id,
    filename: ticket.filename,
    max_bytes: maxBytes(ticket),
    team_name: team.name ?? "",
    status: ticket.status,
    expires_at: toIso(ticket.expires_at)!,
    upload,
  };
}

/** POST /api/drop/complete: as completeUpload, with expiry reported as drop_link_expired. */
export async function completeDropUpload(token: string, meta: RequestMeta): Promise<UploadView> {
  const ctx = await lookupDropTicket(token, meta);
  return finishTicket(ctx.ticket, { plan: ctx.team.plan, expiredCode: "drop_link_expired", entry: dropAuditEntry(ctx, meta) });
}
