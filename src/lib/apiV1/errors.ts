// Error catalog for /api/v1. Messages are read by AI agents, so each one says what to do next.
// No code name or message may mention plans, pricing, upgrades, subscriptions, billing, renewals or trials.

type Details = Record<string, unknown>;
type ErrorDef = { status: number; message: (d: Details) => string };

const UNAUTHORIZED: Record<string, (d: Details) => string> = {
  missing: () =>
    "Send your Clip Dash API key in the Authorization header: Authorization: Bearer cd_live_…. Create a key in Clip Dash under Settings → AI & API.",
  invalid: () =>
    "This API key is not valid. Check that it was copied in full (it starts with cd_live_), or create a new key in Settings → AI & API.",
  web_session: () =>
    "This endpoint takes a Clip Dash API key (cd_live_…), not a website login token. Create a key in Settings → AI & API.",
  revoked: () => "This API key was revoked. Create a new key in Settings → AI & API.",
  expired: (d) => `This API key expired on ${d.expires_at}. Create a new key in Settings → AI & API.`,
};

/** Labels for rate_limited messages, by rate-limit bucket and window length (seconds). */
export const RATE_BUCKET_LABELS: Record<string, string> = {
  all: "requests",
  write: "write requests",
  upload_tickets: "upload tickets",
  posts: "posts",
  drop_ticket: "upload-link requests",
  drop_ip: "upload-link requests",
  approval_email: "approval emails",
};
export const RATE_WINDOW_LABELS: Record<number, string> = { 60: "minute", 3600: "hour", 86400: "day" };

function rateLabels(d: Details): { bucket: string; window: string } {
  const bucket = d.bucket_label ?? RATE_BUCKET_LABELS[String(d.bucket)] ?? "requests";
  const window = d.window_label ?? RATE_WINDOW_LABELS[Number(d.window_seconds)] ?? "minute";
  return { bucket: String(bucket), window: String(window) };
}

/** Why an upload can't be used any more, by details.status (upload_deleted). render_failed has its own message. */
const UPLOAD_GONE_REASONS: Record<string, string> = {
  expired: "no video arrived before its upload link expired",
  failed: "its file was rejected",
};

function uploadDeleted(d: Details): string {
  if (d.upload_id == null) {
    return "This post's video is no longer in Clip Dash. Upload it again with POST /api/v1/uploads and create a new post.";
  }
  if (d.status === "render_failed") {
    return `The captions for upload ${d.upload_id} could not be added. They can be retried in Clip Dash (open the clip in AI Clips and use Retry); then try again, or create a new upload with POST /api/v1/uploads.`;
  }
  const reason = UPLOAD_GONE_REASONS[String(d.status)];
  return reason
    ? `Upload ${d.upload_id} is no longer available: ${reason}. Create a new upload with POST /api/v1/uploads.`
    : `The video for upload ${d.upload_id} has been removed from storage. Upload it again with POST /api/v1/uploads.`;
}

const num = (v: unknown) => (typeof v === "number" ? v.toLocaleString("en-US") : String(v));

/** caption_too_long in the unit the limit counts (details.unit, from captionProblem). */
function captionTooLong(d: Details): string {
  const field = String(d.field);
  const next = `Shorten it, or give this target its own shorter ${field}.`;
  if (d.unit === "x_weighted") {
    return `This ${field} counts as ${num(d.length)} on X (each link counts 23; emoji and many non-Latin characters count 2), and the limit is ${num(d.limit)}. ${next}`;
  }
  if (d.unit === "utf8_bytes") {
    return `${d.platform}'s ${field} is ${num(d.length)} bytes (accented letters take 2, emoji 4), and the limit is ${num(d.limit)} bytes. ${next}`;
  }
  if (d.unit === "utf16") {
    return `${d.platform}'s ${field} is ${num(d.length)} long (emoji count as 2), and the limit is ${num(d.limit)}. ${next}`;
  }
  if (d.unit === "code_points") {
    return `${d.platform}'s ${field} is ${num(d.length)} characters long (some emoji count as 2), and the limit is ${num(d.limit)}. ${next}`;
  }
  return `${d.platform}'s ${field} is ${num(d.length)} characters, and the limit is ${num(d.limit)} characters. ${next}`;
}

/** post_not_editable: by details.reason when there is one, else by details.status. */
function postNotEditable(d: Details): string {
  if (d.reason === "text_post") {
    return `Post ${d.post_id} is a text-only post made on the Clip Dash website, so it can't be changed through the API. Nothing was changed. The person can edit it on the Scheduled page of the website.`;
  }
  if (d.reason === "made_on_website") {
    return `Post ${d.post_id} was made on the Clip Dash website, and a key with mode "prepare" can only cancel posts made through the API. Nothing was deleted. The person can cancel it on the website.`;
  }
  if (d.status === "draft") {
    return `Post ${d.post_id} is a draft made on the Clip Dash website, so it can't be changed through the API. Finish it on the website.`;
  }
  if (d.status === "pending_approval" || d.status === "scheduled") {
    return `Post ${d.post_id} changed while you were editing it. Read it again with GET /api/v1/posts/${d.post_id} and retry.`;
  }
  return `Post ${d.post_id} is ${d.status}, so it can no longer be changed or cancelled. Only posts that are pending_approval or scheduled can be.`;
}

/** post_not_retryable: by details.reason when there is one. */
function postNotRetryable(d: Details): string {
  if (d.reason === "text_post") {
    return `Post ${d.post_id} is a text-only post made on the Clip Dash website, so it can't be retried through the API. Nothing was changed. The person can use Retry on the Scheduled page of the website.`;
  }
  if (d.reason === "may_be_live") {
    return `Post ${d.post_id} may already be on ${d.platform}, so sending it again could post it twice. A person can check there and then use Retry on the Scheduled page of the Clip Dash website.`;
  }
  return `Only failed posts can be retried, and post ${d.post_id} is ${d.status}.`;
}

export const API_ERRORS = {
  unauthorized: { status: 401, message: (d) => (UNAUTHORIZED[String(d.reason)] ?? UNAUTHORIZED.invalid)(d) },
  api_access_disabled: {
    status: 403,
    message: () => "API access is not turned on for this workspace yet. It is in limited preview; contact Clip Dash support to ask for access.",
  },
  team_access_removed: {
    status: 403,
    message: () =>
      "The person who created this key is no longer a member of this workspace, so the key no longer works. A current member can create a new key in Settings → AI & API.",
  },
  access_paused: {
    status: 403,
    message: () =>
      "API access for this workspace is paused. The workspace owner can restore it on the Clip Dash website; this key works again as soon as access is restored.",
  },
  forbidden_mode: {
    status: 403,
    message: (d) => `This key is read-only, so it cannot ${d.action}. Create a key with mode "prepare" in Settings → AI & API.`,
  },
  account_not_allowed: {
    status: 403,
    message: (d) => `Account ${d.account_id} is not available to this key. Use an account id from GET /api/v1/accounts.`,
  },
  platform_disabled: {
    status: 403,
    message: (d) =>
      `${d.reason ?? `Posting to ${d.platform} through the API is not available right now.`} Pick an account on another platform from GET /api/v1/accounts, or post this one from the Clip Dash website.`,
  },
  validation_failed: {
    status: 400,
    message: (d) => `The request is invalid: ${d.first_issue}. error.details.issues lists every problem.`,
  },
  tiktok_choices_made_at_approval: {
    status: 400,
    message: (d) =>
      `TikTok's privacy, comment, duet, stitch and branded-content choices are made by the person on the approval page, so the API does not accept ${d.fields}. Remove them and send the request again.`,
  },
  caption_too_long: { status: 400, message: (d) => captionTooLong(d) },
  upload_not_found: {
    status: 404,
    message: (d) =>
      `Upload ${d.upload_id} was not found in this workspace. List usable uploads with GET /api/v1/uploads, or create one with POST /api/v1/uploads.`,
  },
  upload_not_ready: {
    status: 409,
    message: (d) =>
      d.status === "rendering"
        ? `The video for upload ${d.upload_id} is still being processed. Try again in a minute.`
        : `Upload ${d.upload_id} has no finished video yet (status: ${d.status}). Upload the file and call POST /api/v1/uploads/${d.upload_id}/complete, then try again.`,
  },
  upload_deleted: { status: 410, message: (d) => uploadDeleted(d) },
  unsupported_file_type: {
    status: 415,
    message: () =>
      "Only .mp4, .mov, .m4v and .webm videos are accepted (content types video/mp4, video/quicktime, video/x-m4v, video/webm). Convert the file to MP4 and try again.",
  },
  upload_too_large: {
    status: 413,
    message: (d) => `This video is ${d.size_mb} MB and the largest upload allowed is ${d.max_mb} MB. Compress or trim it and try again.`,
  },
  storage_limit_reached: {
    status: 403,
    message: (d) =>
      `This upload would take the workspace over its ${d.limit_gb} GB storage limit (${d.used_gb} GB in use or reserved). Delete unused drafts or wait for published videos to be cleaned up, then try again.`,
  },
  ticket_expired: { status: 410, message: () => "This upload ticket has expired. Create a new one with POST /api/v1/uploads." },
  upload_missing_file: {
    status: 409,
    message: () =>
      "No file has arrived for this upload yet. PUT the video to put.url from the create response (or open browser_upload_url), then call complete again.",
  },
  upload_completing: { status: 409, message: () => "This upload is being checked right now. Wait 5 seconds and call complete again." },
  upload_rejected: {
    status: 422,
    message: (d) => `The uploaded file was rejected and deleted: ${d.reason}. Create a new upload with an MP4, MOV, M4V or WebM video.`,
  },
  post_not_found: {
    status: 404,
    message: (d) =>
      `Post ${d.post_id} was not found. It may have been rejected, cancelled, or removed after ${d.pending_days} days without approval. GET /api/v1/posts lists current posts.`,
  },
  group_not_found: {
    status: 404,
    message: (d) => `Post group ${d.group_id} was not found. It may have been rejected, cancelled, or removed after ${d.pending_days} days without approval.`,
  },
  post_not_editable: { status: 409, message: (d) => postNotEditable(d) },
  post_not_retryable: { status: 409, message: (d) => postNotRetryable(d) },
  duplicate_post: {
    status: 409,
    message: (d) =>
      `This video already has a post for account ${d.account_id} (post ${d.existing_post_id}, status ${d.existing_status}). If you really want to post it again, resend with "allow_duplicate": true.`,
  },
  x_duplicate_across_accounts: {
    status: 409,
    message: () =>
      `This video already has a post on another X account. X does not allow the same content on more than one account, so it can go to one X account only; allow_duplicate does not change this.`,
  },
  // 409, not 429: waiting a fixed time does not help, and generic clients retry 429s on their own.
  cap_reached: {
    status: 409,
    message: (d) =>
      // The shared limit: never how much of it is used, or by whom.
      d.scope === "project_youtube"
        ? `Clip Dash can't take more YouTube posts through AI apps or the API for ${d.day} (Pacific time). Choose another day, or post this video from the Clip Dash website.`
        : d.scope === "team_youtube"
        ? `This would take the workspace over ${d.limit} YouTube posts made through AI apps or the API for ${d.day} (Pacific time), the most it can have in a day; posts waiting for approval count too. Choose another day, or post this video from the Clip Dash website.`
        : `${d.platform} account ${d.account_id} already has ${d.count} posts within 24 hours of ${d.at}; the limit is ${d.cap} per 24 hours. Choose a time at least 24 hours away from those posts.`,
  },
  rate_limited: {
    status: 429,
    message: (d) => {
      const { bucket, window } = rateLabels(d);
      return `Too many requests: this key may make ${d.limit} ${bucket} per ${window}. Wait ${d.retry_after} seconds (see the Retry-After header) and try again.`;
    },
  },
  rate_limit_unavailable: {
    status: 503,
    message: () =>
      "Clip Dash can't check this key's rate limit right now, so changes are paused for safety. Nothing was changed; try again in a few seconds (see the Retry-After header).",
  },
  idempotency_conflict: {
    status: 409,
    message: () =>
      "This Idempotency-Key was already used with a different request body. Use a new key for a new request, or resend the original body to get the original result.",
  },
  idempotency_in_progress: {
    status: 409,
    message: () => "A request with this Idempotency-Key is still being processed. Wait 5 seconds and send it again with the same key.",
  },
  method_not_allowed: {
    status: 405,
    message: (d) => `${d.method} is not supported here. This endpoint accepts: ${d.allowed}.`,
  },
  not_found: {
    status: 404,
    message: (d) => `There is no API endpoint at ${d.method} ${d.path}. Start with GET /api/v1/me; openapi.yaml lists every endpoint.`,
  },
  internal_error: {
    status: 500,
    message: (d) =>
      `Something went wrong on Clip Dash's side (request ${d.request_id}). Try again in a minute; if it keeps failing, contact support and quote the request id.`,
  },
  drop_link_invalid: { status: 401, message: () => "This upload link is not valid. Ask for a new link." },
  drop_link_expired: { status: 410, message: (d) => `This upload link has expired (links last ${d.hours} hours). Ask for a new link.` },
  drop_link_used: {
    status: 410,
    message: () => "A video has already been uploaded with this link. Each link takes one video; ask for a new link to send another.",
  },
  nothing_pending: {
    status: 409,
    message: () => "Nothing in this post is waiting for approval any more. It may already have been approved, rejected or expired.",
  },
  content_changed: {
    status: 409,
    message: () => "This post changed after the page was loaded. Reload to see the current version, then approve again.",
  },
  choices_missing: {
    status: 400,
    message: (d) => `${d.platform} (${d.account}) still needs: ${d.fields}. Make these choices, then approve.`,
  },
  too_many_keys: {
    status: 409,
    message: (d) => `You already have ${d.count} active keys, the most this workspace allows. Revoke one first.`,
  },
  api_key_not_found: { status: 404, message: () => "That API key was not found." },
} satisfies Record<string, ErrorDef>;

export type ApiErrorCode = keyof typeof API_ERRORS;

export type Issue = { code: string; message: string; path?: string };

export class ApiError extends Error {
  readonly code: ApiErrorCode;
  readonly status: number;
  readonly details?: Record<string, unknown>;

  constructor(code: ApiErrorCode, details?: Record<string, unknown>) {
    const def: ErrorDef = API_ERRORS[code];
    super(def.message(details ?? {}));
    this.name = "ApiError";
    this.code = code;
    this.status = def.status;
    this.details = details;
  }
}

export function apiError(code: ApiErrorCode, details?: Record<string, unknown>): ApiError {
  return new ApiError(code, details);
}

/** Works across module copies (tests load modules in separate sandboxes): name === "ApiError" and a known code. */
export function isApiError(e: unknown): e is ApiError {
  if (typeof e !== "object" || e === null) return false;
  const { name, code } = e as { name?: unknown; code?: unknown };
  return name === "ApiError" && typeof code === "string" && Object.hasOwn(API_ERRORS, code);
}
