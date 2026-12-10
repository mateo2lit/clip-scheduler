// Upload tickets: how a video gets into Clip Dash through the API. Video bytes never pass through
// this server: a ticket hands out a Supabase Storage signed upload URL for a path the server
// chooses (`${teamId}/api/${ticketId}.${ext}`; the ticket id becomes the uploads.id). The drop link
// token is a bearer credential: only its SHA-256 hash is stored, and neither the token, its hash,
// a signed URL nor a file path is ever logged or audited.
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { z } from "zod";
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { getUploadsBucket } from "@/lib/uploadsBucket";
import { apiError } from "@/lib/apiV1/errors";
import { keysetPage } from "@/lib/apiV1/cursor";
import { VIDEO_CONTENT_TYPES, VIDEO_EXTENSIONS, type CreateUploadInput, type ListUploadsQuery } from "@/lib/apiV1/schemas";
import type { Page, UploadTicketCreated, UploadView } from "@/lib/apiV1/responses";
import { dropUrl, v1Url } from "@/lib/apiV1/urls";
import { actorKey, requireMode, type Actor } from "@/lib/auth/actor";
import { audit, auditEntryFor } from "./audit";
import { MAX_UPLOAD_BYTES, UPLOAD_TICKET_TTL_SECONDS, enforce, rateLimit, storageUsage } from "./limits";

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
  duration_seconds: number | string | null;
  width: number | null;
  height: number | null;
  created_at: string;
};

// Never human_token_hash: lookups filter on it, nothing reads it back except the drop lookup.
const TICKET_COLUMNS =
  "id, team_id, user_id, actor, object_path, filename, declared_size, content_type, status, failure_reason, upload_id, expires_at, claimed_at, completed_at, created_at";
const UPLOAD_COLUMNS = "id, team_id, user_id, file_path, file_size, storage_deleted, render_status, duration_seconds, width, height, created_at";

const DAY_MS = 86_400_000;
const GB = 1024 ** 3;
/** Completion is accepted this long after creation; expires_at (2 h) is only the deadline to start. */
const COMPLETE_WINDOW_MS = DAY_MS;

const isUuid = (v: string) => z.uuid().safeParse(v).success;
const toIso = (t: string | null) => (t && !Number.isNaN(Date.parse(t)) ? new Date(t).toISOString() : t);
const numOrNull = (v: unknown) => (v === null || v === undefined || v === "" || !Number.isFinite(Number(v)) ? null : Number(v));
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
  if (input.size_bytes > MAX_UPLOAD_BYTES) throw apiError("upload_too_large", { size_mb: Math.round(input.size_bytes / 1_048_576) });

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
    curl: `curl -X PUT -H "Content-Type: ${contentType}" --data-binary @"${curlFilename(input.filename)}" "${signed.data.signedUrl}"`,
    resumable: {
      endpoint: resumableEndpoint(signed.data.signedUrl),
      headers: { "x-signature": signed.data.token },
      metadata: { bucketName: bucket, objectName: objectPath, contentType },
    },
    browser_upload_url: dropUrl(token),
    complete_url: v1Url(`/uploads/${id}/complete`),
  };
}

async function loadTicket(teamId: string, id: string): Promise<TicketRow | null> {
  const { data, error } = await supabaseAdmin.from("upload_tickets").select(TICKET_COLUMNS).eq("id", id).eq("team_id", teamId).maybeSingle<TicketRow>();
  if (error) throw new Error(`upload ticket lookup failed: ${error.code ?? ""}`.trim());
  return data;
}

async function loadUpload(teamId: string, id: string): Promise<UploadRow | null> {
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
