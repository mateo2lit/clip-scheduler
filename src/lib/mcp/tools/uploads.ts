// Upload tools: Phase 1a's upload tickets, the signed PUT URL and the drop link, plus a text that
// says what to do next. Each service checks the key's mode itself where it writes.
import { z } from "zod";
import { completeUpload, createUploadTicket, getUpload, listUploads } from "@/lib/services/uploadTickets";
import { CreateUploadBody, ListQuery } from "@/lib/apiV1/schemas";
import { ListUploadsResponse, UploadTicketCreatedSchema, UploadViewSchema, type UploadView } from "@/lib/apiV1/responses";
import { defineTool, type AnyMcpTool } from "../types";
import { count, mb } from "../views";

const READ_ONLY = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false };
const MAX_TEXT_LINES = 25;

const UploadIdInput = z.strictObject({ upload_id: z.uuid() });

/** `"name", 12.3 MB · 8 s · 1080×1920`: what is known about the file. */
function fileDetails(v: UploadView): string {
  const size = v.size_bytes !== null ? `, ${mb(v.size_bytes)} MB` : "";
  return `"${v.filename}"${size}${measures(v)}`;
}

/** ` · 8 s · 1080×1920`, each part only when known. */
function measures(v: UploadView): string {
  const duration = v.duration_seconds !== null ? ` · ${Math.round(v.duration_seconds * 10) / 10} s` : "";
  const dimensions = v.width !== null && v.height !== null ? ` · ${v.width}×${v.height}` : "";
  return `${duration}${dimensions}`;
}

/** The text for an upload, chosen from status and usable together. */
function uploadStatusText(v: UploadView): string {
  switch (v.status) {
    case "pending":
      return `Upload ${v.id} is waiting for its file (sending has to start by ${v.expires_at}). A file sent to put.url is finished with complete_upload; a browser-link upload finishes by itself.`;
    case "uploaded":
      return `Upload ${v.id} is being checked; this usually takes a few seconds.`;
    case "completed":
      return v.usable
        ? `Upload ${v.id} is completed and can be used in create_post: ${fileDetails(v)}.`
        : `Upload ${v.id} is completed but cannot be used in a post right now: its video is still being processed, or it was removed from storage. get_upload again in a minute shows whether it became usable; list_uploads lists the uploads that can be used.`;
    case "failed":
      return `Upload ${v.id} failed: ${v.error ?? "the file could not be used"}. create_upload starts a new upload.`;
    case "expired":
      return `Upload ${v.id} expired before a file arrived. create_upload starts a new upload.`;
  }
}

export const listUploadsTool = defineTool({
  name: "list_uploads",
  title: "List uploads",
  description:
    "Lists videos already uploaded to this workspace, by any of its members, that can be used in a post (still stored and not being processed), newest first, with size, duration and dimensions. Results are paginated with next_cursor.",
  annotations: READ_ONLY,
  write: false,
  input: z.strictObject({ cursor: ListQuery.shape.cursor, limit: z.number().int().min(1).max(25).default(10) }),
  output: ListUploadsResponse,
  fieldDocs: { cursor: "next_cursor from the previous page.", limit: "1 to 25; default 10." },
  errors: [],
  run: async (actor, { cursor, limit }) => {
    const page = await listUploads(actor, { cursor, limit });
    if (page.uploads.length === 0) return { data: page, text: "No usable uploads. create_upload starts one." };
    const lines = page.uploads.slice(0, MAX_TEXT_LINES).map((u) =>
      `- ${u.filename} · id ${u.id}${u.size_bytes !== null ? ` · ${mb(u.size_bytes)} MB` : ""}${measures(u)} · uploaded ${u.created_at}`,
    );
    const head = `${count(page.uploads.length, "usable upload")}${page.next_cursor ? "; more with cursor" : ""}:`;
    return { data: page, text: [head, ...lines].join("\n") };
  },
});

export const createUploadTool = defineTool({
  name: "create_upload",
  title: "Start a video upload",
  description:
    "Starts a video upload and returns two ways to deliver the file: a signed URL that accepts an HTTP PUT of the file bytes (with a ready curl command and details for a resumable upload), and a browser link where a person can drop the file without signing in. Sending has to start within 2 hours, and the upload has to be finished within 24 hours. A finished upload that no post uses is deleted 7 days after it was finished. Accepted formats: MP4, MOV, M4V and WebM, up to 1 GB.",
  annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
  write: true,
  input: CreateUploadBody,
  output: UploadTicketCreatedSchema,
  fieldDocs: {
    filename: "The file's name, including its extension (.mp4, .mov, .m4v or .webm), without control characters.",
    size_bytes: "The file's exact size in bytes.",
    content_type: "video/mp4, video/quicktime, video/x-m4v or video/webm.",
  },
  errors: ["rate_limit_unavailable", "forbidden_mode", "unsupported_file_type", "upload_too_large", "storage_limit_reached", "rate_limited"],
  run: async (actor, input) => {
    const u = await createUploadTicket(actor, input);
    const size = u.size_bytes !== null ? ` (${mb(u.size_bytes)} MB)` : "";
    const text = [
      `Upload ${u.id} is waiting for "${u.filename}"${size}. Sending has to start by ${u.expires_at} (2 hours), and the upload has to be finished within 24 hours of now. Two ways to send the file:`,
      `1. From a machine that has the file: HTTP PUT the bytes to put.url with the headers in put.headers (curl holds a ready curl -T command, run from the folder that has the file; resumable has the details for a resumable upload of a large file), then call complete_upload with upload_id ${u.id}.`,
      `2. From a person's browser: ${u.browser_upload_url} opens a page where the file can be dropped without signing in; that page finishes the upload itself. The link accepts one file and works as a credential for this upload only.`,
      `get_upload with upload_id ${u.id} shows the status; "completed" with usable true means the video can be used in create_post. A finished upload that no post uses is deleted after 7 days.`,
    ].join("\n");
    return { data: u, text };
  },
});

export const completeUploadTool = defineTool({
  name: "complete_upload",
  title: "Finish a video upload",
  description:
    "Checks a file that was sent to an upload's signed URL (real size, video container, duration and dimensions) and makes it usable in posts. Accepted until 24 hours after create_upload. Calling it again on a completed upload returns the same result. Uploads made through the browser link are finished by that page.",
  annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  write: true,
  input: UploadIdInput,
  output: UploadViewSchema,
  fieldDocs: { upload_id: "The id returned by create_upload." },
  errors: ["rate_limit_unavailable", "forbidden_mode", "upload_not_found", "ticket_expired", "upload_missing_file", "upload_completing", "upload_rejected"],
  run: async (actor, { upload_id }) => {
    const v = await completeUpload(actor, upload_id);
    const text = v.status === "completed" && v.usable
      ? `Upload ${v.id} is completed: ${fileDetails(v)}. It can be used as upload_id in create_post.`
      : uploadStatusText(v);
    return { data: v, text };
  },
});

export const getUploadTool = defineTool({
  name: "get_upload",
  title: "Get upload status",
  description:
    "Returns the status of one upload: pending (waiting for the file), uploaded (being checked), completed, failed or expired, with size, duration and dimensions once known. usable says whether the video can be used in a post now; a completed upload is not usable while its video is being processed or after it was removed from storage.",
  annotations: READ_ONLY,
  write: false,
  input: UploadIdInput,
  output: UploadViewSchema,
  errors: ["upload_not_found"],
  run: async (actor, { upload_id }) => {
    const v = await getUpload(actor, upload_id);
    return { data: v, text: uploadStatusText(v) };
  },
});

export const UPLOAD_TOOLS: AnyMcpTool[] = [listUploadsTool, createUploadTool, completeUploadTool, getUploadTool];
