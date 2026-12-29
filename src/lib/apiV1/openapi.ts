// The OpenAPI 3.1 description of /api/v1, built from the zod schemas. scripts/generate-openapi.mjs
// writes it to openapi/openapi.yaml; scripts/test-api-v1-openapi.mjs fails when that file is stale
// or when a v1 route is missing here. Imports only pure schema modules (no database, no services).
import { z } from "zod";
import { API_ERRORS, type ApiErrorCode } from "./errors";
import { MAX_JSON_BODY_CHARS } from "./parse";
import { PLATFORM_SETTINGS } from "./platformSettings";
import {
  ApiAccountSchema,
  DeletedPostSchema,
  IssueSchema,
  ListAccountsResponse,
  ListPostsResponse,
  ListUploadsResponse,
  PostGroupViewSchema,
  PostValidationSchema,
  PostViewSchema,
  PublishedTextSchema,
  UploadTicketCreatedSchema,
  UploadViewSchema,
  WorkspaceSchema,
} from "./responses";
import { CreatePostBody, CreateUploadBody, ListPostsQuery, ListQuery, PLATFORMS, PLATFORM_LABELS, PostTarget, Schedule, UpdatePostBody } from "./schemas";

type Json = Record<string, unknown>;

// ---- YAML ----

/** A JSON string literal (valid YAML 1.2) with every non-ASCII character escaped, so the file stays ASCII. */
function quote(s: string): string {
  let out = "";
  for (const ch of JSON.stringify(s)) {
    const cp = ch.codePointAt(0)!;
    out += cp < 0x7f ? ch : cp > 0xffff ? `\\U${cp.toString(16).padStart(8, "0")}` : `\\u${cp.toString(16).padStart(4, "0")}`;
  }
  return out;
}

const isBlock = (v: unknown) =>
  v !== null && typeof v === "object" && (Array.isArray(v) ? v.length > 0 : Object.values(v as object).some((x) => x !== undefined));

/** Block-style YAML with every key and string JSON-quoted; no YAML dependency. */
export function toYaml(value: unknown, indent = 0): string {
  const pad = "  ".repeat(indent);
  if (typeof value === "string") return quote(value);
  if (value === null || value === undefined || typeof value !== "object") return JSON.stringify(value ?? null);
  if (Array.isArray(value)) {
    if (value.length === 0) return "[]";
    return value.map((v) => `\n${pad}- ${isBlock(v) ? toYaml(v, indent + 1).trimStart() : toYaml(v, indent + 1)}`).join("");
  }
  // Like JSON, a key whose value is undefined is left out.
  const entries = Object.entries(value as Record<string, unknown>).filter(([, v]) => v !== undefined);
  if (entries.length === 0) return "{}";
  return entries.map(([k, v]) => `\n${pad}${quote(k)}:${isBlock(v) ? toYaml(v, indent + 1) : ` ${toYaml(v, indent + 1)}`}`).join("");
}

// ---- Routes ----

const OUTPUTS = {
  Workspace: WorkspaceSchema,
  ListAccountsResponse,
  ApiAccount: ApiAccountSchema,
  UploadView: UploadViewSchema,
  UploadTicketCreated: UploadTicketCreatedSchema,
  ListUploadsResponse,
  PublishedText: PublishedTextSchema,
  PostView: PostViewSchema,
  PostGroupView: PostGroupViewSchema,
  ListPostsResponse,
  PostValidation: PostValidationSchema,
  DeletedPost: DeletedPostSchema,
  Issue: IssueSchema,
} as const;

const SETTINGS_NAMES = PLATFORMS.map((p) => `${PLATFORM_LABELS[p]}Settings`);
const INPUTS: Record<string, z.ZodType> = {
  CreateUploadBody,
  CreatePostBody,
  UpdatePostBody,
  PostTarget,
  Schedule,
  ...Object.fromEntries(PLATFORMS.map((p, i) => [SETTINGS_NAMES[i], PLATFORM_SETTINGS[p]])),
};

export type RouteDoc = {
  method: "get" | "post" | "patch" | "delete";
  /** Relative to /api/v1, with {param} placeholders named as the route folders are. */
  path: string;
  /** The service function the route calls. */
  operationId: string;
  tag: "Workspace" | "Uploads" | "Posts";
  summary: string;
  description: string;
  body?: "CreateUploadBody" | "CreatePostBody" | "UpdatePostBody";
  query?: z.ZodObject;
  response: keyof typeof OUTPUTS;
  status: 200 | 201;
  errors: ApiErrorCode[];
  idempotencyHeader?: true;
};

// Every key route can answer these; writes (anything but GET, and not /posts/validate) also these.
const KEY_ERRORS: ApiErrorCode[] = ["unauthorized", "api_access_disabled", "team_access_removed", "access_paused", "rate_limited", "internal_error"];
const WRITE_ERRORS: ApiErrorCode[] = [...KEY_ERRORS, "rate_limit_unavailable"];
const UPLOAD_USE_ERRORS: ApiErrorCode[] = ["upload_not_found", "upload_not_ready", "upload_deleted"];
const RETENTION = "A video uploaded through the API that has no posts is deleted 7 days after it was completed.";

export const ROUTES: RouteDoc[] = [
  {
    method: "get", path: "/me", operationId: "getWorkspace", tag: "Workspace", response: "Workspace", status: 200,
    summary: "This workspace, this key and its limits",
    description: "The workspace, this key (mode, account list, expiry), storage in use, and the numeric limits that apply to this key. A good first call.",
    errors: KEY_ERRORS,
  },
  {
    method: "get", path: "/accounts", operationId: "listAccounts", tag: "Workspace", response: "ListAccountsResponse", status: 200,
    summary: "Accounts this key can post to",
    description:
      "The accounts this key can post to: the accounts the key's owner connected in ClipDash, narrowed by the key's account list, on platforms open to the API. "
      + "publish_mode is \"approval\" when posts to the account wait for the owner's approval, \"auto\" when they can be scheduled without it (only with a key in auto mode). "
      + "posts_remaining_today is how many more posts fit on the account within 24 hours of now. needs_reconnect: the owner must reconnect the account on the website before posts can go out.",
    errors: KEY_ERRORS,
  },
  {
    method: "post", path: "/uploads", operationId: "createUploadTicket", tag: "Uploads", body: "CreateUploadBody", response: "UploadTicketCreated", status: 201,
    summary: "Start an upload",
    description:
      "Creates an upload ticket and says where to send the video. Send the file with a PUT to put.url with put.headers (curl is a ready-made command), "
      + "or use the resumable (TUS) endpoint for large files, or give browser_upload_url to a person, who can drop the file on that page. "
      + "The upload link must be used within 2 hours, and the upload completed within 24 hours (call complete_url, POST /uploads/{id}/complete); after that the ticket expires and its file is deleted. "
      + "Accepted: .mp4, .mov, .m4v and .webm, up to 1 GB; the file may be at most 5% larger than size_bytes. The id is the upload id used in POST /posts. "
      + RETENTION,
    errors: [...WRITE_ERRORS, "forbidden_mode", "validation_failed", "unsupported_file_type", "upload_too_large", "storage_limit_reached"],
  },
  {
    method: "get", path: "/uploads", operationId: "listUploads", tag: "Uploads", query: ListQuery, response: "ListUploadsResponse", status: 200,
    summary: "Usable uploads",
    description: "The workspace's uploads that can be used in a post (file still stored, not being processed), newest first, including ones made on the website. Pass next_cursor back as cursor for the next page. " + RETENTION,
    errors: [...KEY_ERRORS, "validation_failed"],
  },
  {
    method: "get", path: "/uploads/{id}", operationId: "getUpload", tag: "Uploads", response: "UploadView", status: 200,
    summary: "One upload",
    description: "An upload or an unfinished upload ticket of this workspace. usable: true means it can be used in POST /posts. " + RETENTION,
    errors: [...KEY_ERRORS, "upload_not_found"],
  },
  {
    method: "post", path: "/uploads/{id}/complete", operationId: "completeUpload", tag: "Uploads", response: "UploadView", status: 200,
    summary: "Finish an upload",
    description:
      "Checks the uploaded file (it exists, its size, that it is a video) and makes the upload usable. Call it after the file has been sent. "
      + "Calling it again returns the same result. A file that fails the checks is deleted and the ticket answers upload_rejected from then on. "
      + "Completion is accepted up to 24 hours after the ticket was created. An id from a website upload returns that upload.",
    errors: [...WRITE_ERRORS, "forbidden_mode", "upload_not_found", "ticket_expired", "upload_missing_file", "upload_completing", "upload_rejected"],
  },
  {
    method: "post", path: "/posts", operationId: "createPost", tag: "Posts", body: "CreatePostBody", response: "PostGroupView", status: 201, idempotencyHeader: true,
    summary: "Create posts (one group)",
    description:
      "Creates one post group: one post per target account, all with the same video. Created posts wait for the account owner's approval in ClipDash unless the response says otherwise: "
      + "approval_required is true (and approval_url is set) while they wait, each post's status is pending_approval or scheduled, and each post's warnings say why it waits and what the approval page will ask. "
      + "A group is approved or rejected as a whole. A post waiting for approval expires after 7 days: it is deleted if nobody approved it by then. "
      + "schedule {\"type\":\"now\"} posts as soon as the group is approved (or on the next run if it needs no approval); {\"type\":\"at\",\"at\":\"<ISO-8601 time with offset>\"} posts at that time. The API cannot create drafts. "
      + "A target may give its own caption, title and settings (per platform, see PostTarget.settings). TikTok's privacy, comment, duet, stitch and branded-content choices are made by a person on the approval page, so they are refused here. "
      + "Every check runs before anything is stored, and the group is stored whole or not at all. Call POST /posts/validate first to see every problem at once.",
    errors: [
      ...WRITE_ERRORS, "forbidden_mode", "validation_failed", "tiktok_choices_made_at_approval", "caption_too_long", ...UPLOAD_USE_ERRORS,
      "account_not_allowed", "platform_disabled", "duplicate_post", "x_duplicate_across_accounts", "cap_reached", "idempotency_conflict", "idempotency_in_progress",
    ],
  },
  {
    method: "get", path: "/posts", operationId: "listPosts", tag: "Posts", query: ListPostsQuery, response: "ListPostsResponse", status: 200,
    summary: "List posts",
    description: "Posts on the accounts this key can see (whoever created them), newest first. Filter by status, platform, or since (created at or after). Pass next_cursor back as cursor for the next page.",
    errors: [...KEY_ERRORS, "validation_failed"],
  },
  {
    method: "post", path: "/posts/validate", operationId: "validatePost", tag: "Posts", body: "CreatePostBody", response: "PostValidation", status: 200,
    summary: "Check a post without creating it",
    description:
      "Runs every check POST /posts would run, with the same body, and creates nothing. Reports every problem (top level and per target), the text each platform will receive (published_text), "
      + "warnings, the approval choices still to make, whether the group will need approval, and what is left of this key's posts per day. "
      + "Problems with the post are reported in the 200 response (valid: false), not as errors. Read-only keys may call it, and it does not count as a write. "
      + "For a read-only key, valid: true means the content would be accepted; the key itself cannot create posts, and each target's warnings say so.",
    errors: [...KEY_ERRORS, "validation_failed"],
  },
  {
    method: "get", path: "/posts/{id}", operationId: "getPost", tag: "Posts", response: "PostView", status: 200,
    summary: "One post",
    description: "A post on an account this key can see. An id that does not exist, or is not visible to this key, is post_not_found.",
    errors: [...KEY_ERRORS, "post_not_found"],
  },
  {
    method: "patch", path: "/posts/{id}", operationId: "updatePost", tag: "Posts", body: "UpdatePostBody", response: "PostView", status: 200,
    summary: "Change a post's text or time",
    description:
      "Changes caption (description is another name for it), title and/or scheduled_for of a post that is pending_approval or scheduled. "
      + "With a prepare key, any change to a scheduled post (its time too) sends it back for approval. With an auto key, a text change does so unless the post was made through the API and could skip approval now, and a later time keeps the status, except on TikTok, YouTube, LinkedIn and Pinterest, where it waits for approval again. With any key, an earlier time sends a post that a person approved or made on the website back for approval. "
      + "Any change to a pending post restarts its 7-day approval window. Sending values equal to the current ones changes nothing. "
      + "A text-only post made on the website is refused (post_not_editable): it is edited there.",
    errors: [...WRITE_ERRORS, "forbidden_mode", "validation_failed", "post_not_found", "post_not_editable", "platform_disabled", "caption_too_long", "cap_reached"],
  },
  {
    method: "delete", path: "/posts/{id}", operationId: "cancelPost", tag: "Posts", response: "DeletedPost", status: 200,
    summary: "Cancel a post",
    description: "Deletes a post that is pending_approval or scheduled. A prepare key can cancel only posts made through the API (post_not_editable otherwise, and nothing is deleted); an auto key also posts and drafts made on the website. The upload is not deleted with it. " + RETENTION,
    errors: [...WRITE_ERRORS, "forbidden_mode", "post_not_found", "post_not_editable"],
  },
  {
    method: "post", path: "/posts/{id}/retry", operationId: "retryPost", tag: "Posts", response: "PostView", status: 200,
    summary: "Retry a failed post",
    description:
      "Sends a failed post again now. With a prepare key it always waits for approval first, even if a person approved it before. With an auto key, a post a person approved, or one made on the website, goes back to scheduled, "
      + "and a post that skipped approval does so only if it could skip it now; otherwise it waits for approval again. On TikTok, YouTube, LinkedIn and Pinterest it always waits for approval again. Counts toward this key's posts per day and the account's 24-hour limit. "
      + "A post is never sent twice: when the platform already has the video, the post goes back to processing and ClipDash checks on it; when it may already be live, the retry is refused (post_not_retryable) and a person decides on the website. A text-only post made on the website is refused too: it is retried there.",
    errors: [...WRITE_ERRORS, "forbidden_mode", "post_not_found", "post_not_retryable", "platform_disabled", "upload_deleted", "upload_not_ready", "cap_reached"],
  },
  {
    method: "get", path: "/post-groups/{group_id}", operationId: "getPostGroup", tag: "Posts", response: "PostGroupView", status: 200,
    summary: "One post group",
    description: "The posts of a group that are on accounts this key can see, with the group's overall status. Use it to follow a group from approval to publication.",
    errors: [...KEY_ERRORS, "group_not_found"],
  },
];

// ---- Document ----

const ref = (name: string) => ({ $ref: `#/components/schemas/${name}` });

/** Field notes added to the generated component schemas (the zod schemas carry no descriptions). */
const FIELD_NOTES: Record<string, Record<string, string>> = {
  CreateUploadBody: {
    filename:
      "The video's file name, 1 to 255 characters after trimming, ending in .mp4, .mov, .m4v or .webm. It must not contain control or formatting characters "
      + "(for example line breaks, NUL or right-to-left marks); the zero-width joiner and non-joiner used in emoji and some scripts are allowed.",
  },
  PublishedText: {
    title: "The title the platform receives (null where the platform has none).",
    caption: "The text the platform receives, exactly as it will be sent.",
    truncated: "true when ClipDash cuts the text to the platform's limit before sending it.",
    will_fail: "Why the platform will refuse this text, or null.",
  },
  PostView: {
    status: "processing: the platform is still processing the video.",
    published_text: "What the platform will receive (or received).",
    approval_required: "true while the post waits for the account owner's approval; approval_url is set then.",
    approval_url: "The page where the account owner approves or rejects the group (for a person, not for the API).",
    needs_choices: "Choices the approval page will ask for (for example tiktok, privacy_status, board_id).",
    source: "Where the post was made: web (the ClipDash website), api or mcp.",
    read_only: "true when this key cannot change the post.",
    warnings: "Notes about this post: why it waits for approval, what the approval page will ask, what ClipDash could not check. Filled in when the post is created; empty when a stored post is read back.",
  },
  PostGroupView: {
    approval_required: "true while any post of the group waits for approval; approval_url is set then.",
    approval_url: "The page where the account owner approves or rejects the group (for a person, not for the API).",
  },
  PostValidation: {
    valid: "true when POST /posts with this body would be accepted now. For a read-only key: true when the content would be accepted (the key itself cannot create posts).",
    approval_required: "true when the group would wait for approval.",
    key_posts_remaining_today: "What is left of this key's posts per day (null when it could not be read). Each target's posts_remaining is the account's own allowance.",
    errors: "Problems with the request as a whole.",
  },
  UploadView: {
    usable: "true when the upload can be used in POST /posts.",
    expires_at: "Until when the upload links work (unfinished tickets only).",
    error: "Why the file was rejected (failed tickets only).",
  },
  ApiAccount: {
    publish_mode: "approval: posts wait for the owner's approval; auto: posts can be scheduled without it.",
    posts_remaining_today: "How many more posts fit on this account within 24 hours of now.",
  },
};

/** Drops JSON-Schema noise from a component: $schema/$id, and the long regex next to a uuid or date-time format. */
function tidy(node: unknown, output: boolean): void {
  if (Array.isArray(node)) return node.forEach((n) => tidy(n, output));
  if (!node || typeof node !== "object") return;
  const o = node as Json;
  delete o.$schema;
  delete o.$id;
  if ((o.format === "uuid" || o.format === "date-time") && typeof o.pattern === "string") delete o.pattern;
  // Many validators can't read Unicode property escapes (\p{...}); such rules are described in words instead.
  if (typeof o.pattern === "string" && o.pattern.includes("\\p{")) delete o.pattern;
  // Responses may gain fields; callers must not reject unknown ones. Request bodies stay strict.
  if (output && o.additionalProperties === false) delete o.additionalProperties;
  for (const v of Object.values(o)) tidy(v, output);
}

function components(schemas: Record<string, z.ZodType>, io: "input" | "output"): Record<string, Json> {
  const registry = z.registry<{ id: string }>();
  for (const [id, schema] of Object.entries(schemas)) registry.add(schema, { id });
  const out = z.toJSONSchema(registry, {
    target: "draft-2020-12",
    io,
    unrepresentable: "any",
    uri: (id) => `#/components/schemas/${id}`,
  }).schemas as Record<string, Json>;
  tidy(out, io === "output");
  return out;
}

function addNotes(schemas: Record<string, Json>): void {
  for (const [name, notes] of Object.entries(FIELD_NOTES)) {
    const props = schemas[name]?.properties as Record<string, Json> | undefined;
    if (!props) continue;
    for (const [field, description] of Object.entries(notes)) if (props[field]) props[field] = { description, ...props[field] };
  }
}

const STATUS_TEXT: Record<number, string> = {
  200: "OK", 201: "Created", 400: "Bad request", 401: "Unauthorized", 403: "Forbidden", 404: "Not found", 409: "Conflict",
  405: "Method not allowed", 410: "Gone", 413: "Too large", 415: "Unsupported file type", 422: "File rejected", 429: "Too many requests", 500: "Server error", 503: "Unavailable",
};

const HEADERS: Record<string, Json> = {
  "X-Request-Id": { description: "This request's id. Quote it when contacting support.", schema: { type: "string" } },
  "X-RateLimit-Limit": { description: "The limit of this key's rate-limit window that is closest to running out. Not sent when the key itself is refused (401, or 403 from the key checks).", schema: { type: "integer" } },
  "X-RateLimit-Remaining": { description: "Requests left in that window.", schema: { type: "integer" } },
  "X-RateLimit-Reset": { description: "When that window resets, in Unix seconds.", schema: { type: "integer" } },
  "Retry-After": { description: "Seconds to wait before trying again.", schema: { type: "integer" } },
  "Idempotent-Replayed": {
    description: "\"true\" when this is the stored result of an earlier request with the same Idempotency-Key and body (nothing new was created).",
    schema: { type: "string", enum: ["true"] },
  },
};
const headerRefs = (names: string[]) => Object.fromEntries(names.map((n) => [n, { $ref: `#/components/headers/${n}` }]));
const RATE = ["X-RateLimit-Limit", "X-RateLimit-Remaining", "X-RateLimit-Reset"];

function errorResponse(status: number, codes: ApiErrorCode[]): Json {
  // 401 and 403 include the key checks, which refuse before any rate check, so no rate headers are promised there.
  const names = ["X-Request-Id", ...(status === 401 || status === 403 ? [] : RATE), ...(status === 429 || status === 503 ? ["Retry-After"] : [])];
  return {
    description: `${STATUS_TEXT[status] ?? "Error"}: ${codes.join(", ")}`,
    headers: headerRefs(names),
    content: {
      "application/json": {
        schema: { allOf: [ref("ErrorEnvelope"), { properties: { error: { properties: { code: { enum: codes } } } } }] },
      },
    },
  };
}

function operation(r: RouteDoc): Json {
  const parameters: Json[] = [];
  for (const name of [...r.path.matchAll(/\{(\w+)\}/g)].map((m) => m[1])) {
    parameters.push({
      name, in: "path", required: true,
      description: "A UUID. An id that is not a UUID, or not visible to this key, gets the not-found error.",
      schema: { type: "string", format: "uuid" },
    });
  }
  if (r.query) {
    const q = z.toJSONSchema(r.query, { target: "draft-2020-12", io: "input", unrepresentable: "any" }) as Json;
    tidy(q, false);
    const required = (q.required as string[] | undefined) ?? [];
    const notes: Record<string, string> = {
      cursor: "next_cursor from the previous page.",
      limit: "Items per page (1 to 100).",
      status: "Only posts with this status.",
      platform: "Only posts on this platform.",
      since: "Only posts created at or after this time.",
    };
    for (const [name, schema] of Object.entries(q.properties as Record<string, Json>)) {
      parameters.push({ name, in: "query", required: required.includes(name), ...(notes[name] ? { description: notes[name] } : {}), schema });
    }
  }
  if (r.idempotencyHeader) {
    parameters.push({
      name: "Idempotency-Key", in: "header", required: false,
      description:
        "Optional, recommended. A string of 1 to 255 characters, unique per group you mean to create. Repeating the request with the same key and body within 24 hours returns the first result "
        + "(with Idempotent-Replayed: true) instead of creating the posts again. The same key with a different body is refused with idempotency_conflict.",
      schema: { type: "string", minLength: 1, maxLength: 255 },
    });
  }

  const byStatus = new Map<number, ApiErrorCode[]>();
  for (const code of new Set(r.errors)) byStatus.set(API_ERRORS[code].status, [...(byStatus.get(API_ERRORS[code].status) ?? []), code]);
  const responses: Json = {
    [String(r.status)]: {
      description: STATUS_TEXT[r.status],
      headers: headerRefs(["X-Request-Id", ...RATE, ...(r.idempotencyHeader ? ["Idempotent-Replayed"] : [])]),
      content: {
        "application/json": {
          schema: { type: "object", required: ["ok", "data"], properties: { ok: { const: true }, data: ref(r.response) } },
        },
      },
    },
  };
  for (const status of [...byStatus.keys()].sort((a, b) => a - b)) responses[String(status)] = errorResponse(status, byStatus.get(status)!);

  return {
    operationId: r.operationId,
    tags: [r.tag],
    summary: r.summary,
    description: r.description,
    ...(parameters.length ? { parameters } : {}),
    ...(r.body ? { requestBody: { required: true, content: { "application/json": { schema: ref(r.body) } } } } : {}),
    responses,
  };
}

const INTRO = [
  "Upload a video to ClipDash and schedule it to the social accounts a person connected there (YouTube, TikTok, Instagram, Facebook, LinkedIn, Bluesky, X, Pinterest). Written for developers and for AI agents.",
  "",
  "Keys: send `Authorization: Bearer cd_live_...`. A person creates keys in ClipDash under Settings > AI & API. A key acts for the person who created it and reaches only the accounts that person connected, narrowed by the key's account list. "
    + "Modes: read (read and validate only), prepare (new posts wait for approval, and so do posts the key changes or retries), auto (posts skip approval only where the account's publish_mode is auto).",
  "",
  "Approval: created posts wait for the account owner's approval in ClipDash unless the response says otherwise. While they wait, approval_required is true and approval_url is the page where that person approves or rejects them; "
    + "posts not approved within 7 days are deleted. TikTok's privacy, comment, duet, stitch and branded-content choices are made by a person on the approval page, so the API does not accept them.",
  "",
  "Steps: 1. GET /me and GET /accounts. 2. POST /uploads, send the file to put.url (or give browser_upload_url to a person), then POST /uploads/{id}/complete. "
    + "3. POST /posts/validate (optional), then POST /posts with an Idempotency-Key. 4. GET /post-groups/{group_id} or GET /posts/{id} to follow the posts.",
  "",
  "Responses: success is `{ \"ok\": true, \"data\": ... }`; an error is `{ \"ok\": false, \"error\": { \"code\", \"message\", \"details\"? } }`. code is stable; message says what to do next. "
    + "Every response has X-Request-Id; once the key is accepted, X-RateLimit-Limit, X-RateLimit-Remaining and X-RateLimit-Reset; 429 and 503 add Retry-After. A path that does not exist answers 404 not_found; a method a path does not take answers 405 method_not_allowed.",
  "",
  `Requests: bodies are JSON of at most ${MAX_JSON_BODY_CHARS.toLocaleString("en-US")} characters.`,
  "",
  "Limits: per key, requests and write requests per minute, upload tickets per hour and posts per day; per account, posts per 24 hours. GET /me returns the numbers; GET /accounts returns what is left per account.",
  "",
  "Lists return next_cursor; pass it back as ?cursor= for the next page (null means the last page).",
].join("\n");

export function buildOpenApi(): Json {
  const outputs = components(OUTPUTS, "output");
  const inputs = components(INPUTS, "input");
  addNotes(outputs);
  addNotes(inputs);

  // settings is a free-form record in zod (the service picks the schema by the account's platform).
  const target = inputs.PostTarget.properties as Record<string, Json>;
  target.settings = {
    description:
      "Settings for this target's platform: the one schema below that matches the account's platform applies, and unknown keys are refused. "
      + "TikTok's privacy, comment, duet, stitch and branded-content choices are not accepted here; a person makes them on the approval page.",
    anyOf: SETTINGS_NAMES.map(ref),
  };

  const codes = Object.keys(API_ERRORS) as ApiErrorCode[];
  const used = new Set(ROUTES.flatMap((r) => r.errors));
  const errorCode: Json = {
    type: "string",
    enum: codes,
    description:
      "Every error code with its HTTP status: " + codes.map((c) => `${c} (${API_ERRORS[c].status})`).join(", ") + ". "
      + `Codes no operation lists (${codes.filter((c) => !used.has(c)).join(", ")}) come from ClipDash's own pages or from paths that do not exist.`,
    "x-http-status": Object.fromEntries(codes.map((c) => [c, API_ERRORS[c].status])),
  };

  const paths: Record<string, Record<string, Json>> = {};
  for (const r of ROUTES) (paths[r.path] ??= {})[r.method] = operation(r);

  return {
    openapi: "3.1.0",
    info: { title: "ClipDash API", version: "1.0.0-preview", description: INTRO },
    servers: [{ url: "https://clipdash.org/api/v1" }],
    security: [{ ApiKey: [] }],
    tags: [
      { name: "Workspace", description: "The workspace, the key and the accounts it can post to." },
      { name: "Uploads", description: "Getting a video into ClipDash." },
      { name: "Posts", description: "Creating, following and changing posts." },
    ],
    paths,
    components: {
      securitySchemes: {
        ApiKey: {
          type: "http",
          scheme: "bearer",
          bearerFormat: "cd_live_…",
          description: "A ClipDash API key: cd_live_ followed by 43 characters. Shown once when created; create and revoke keys in Settings > AI & API.",
        },
      },
      headers: HEADERS,
      schemas: {
        ...outputs,
        ...inputs,
        ErrorCode: errorCode,
        ErrorEnvelope: {
          type: "object",
          required: ["ok", "error"],
          properties: {
            ok: { const: false },
            error: {
              type: "object",
              required: ["code", "message"],
              properties: {
                code: ref("ErrorCode"),
                message: { type: "string", description: "What went wrong and what to do next, in plain English." },
                details: {
                  type: "object",
                  additionalProperties: {},
                  description: "Facts behind the error (ids, limits, the time to wait). validation_failed: issues lists every problem with its path. Never sent with internal_error.",
                },
              },
            },
          },
        },
      },
    },
  };
}
