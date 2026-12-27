// Tool errors for MCP: Phase 1a's code and message unchanged, plus an MCP-only hint naming the tool
// to use next. Also the JSON-RPC error bodies the /api/mcp route answers at the HTTP level.
import { ApiError, isApiError, type ApiErrorCode } from "@/lib/apiV1/errors";
import { capText } from "./result";
import type { ToolCallResult } from "./types";

export const TOOL_HINTS: Partial<Record<ApiErrorCode, string>> = {
  unauthorized:
    "The key's owner can create a new key on the Clip Dash website under Settings → AI & API and put it in this connector's settings.",
  rate_limited: "error.details.retry_after is the number of seconds to wait.",
  rate_limit_unavailable: "Nothing was changed; the same call can be repeated in a few seconds.",
  forbidden_mode: "This key is read-only. The key's owner can create a key with mode prepare on the Clip Dash website.",
  account_not_allowed: "list_accounts returns the account ids this key can use.",
  platform_disabled: "list_accounts lists the accounts available through this connector, and under unavailable_platforms why a platform is not.",
  tiktok_choices_made_at_approval: "TikTok choices are made by a person on the approval page; leave them out of settings.",
  upload_not_found: "list_uploads lists usable uploads; create_upload starts a new one.",
  upload_not_ready: "get_upload with this upload_id shows when the video is ready: status completed and usable true.",
  upload_deleted: "create_upload starts a new upload.",
  ticket_expired: "create_upload starts a new upload.",
  upload_missing_file: "Send the file to put.url from create_upload, or give the person browser_upload_url; then call complete_upload.",
  upload_completing: "Call complete_upload again in 5 seconds.",
  post_not_found: "list_posts lists current posts.",
  group_not_found: "list_posts lists current posts.",
  post_not_editable:
    "get_post shows the post's current status and source. A draft made on the website cannot be edited here, and only a key with mode auto can cancel what was made there.",
  post_not_retryable: "get_post shows the post's current status.",
  duplicate_post:
    "get_post with post_id = error.details.existing_post_id shows the existing post. create_post with allow_duplicate: true posts the same video to that account again.",
  x_duplicate_across_accounts:
    "This video already has a post on another X account in this workspace, and X takes the same video on one X account only. Leave the X account out of this post, or post a different video to it.",
  cap_reached:
    "list_accounts shows posts_remaining_today per account; validate_post shows posts_remaining per target at the chosen time.",
  idempotency_conflict:
    "This idempotency_key was used with different arguments. A new post needs a new idempotency_key; resending the original arguments returns the original result.",
  idempotency_in_progress:
    "The first call with this idempotency_key is still running; the same call with the same key can be repeated in 5 seconds.",
};

/**
 * Any thrown value as a tool error. An ApiError keeps its code, message and details; anything else
 * is internal_error naming the request id (only the error's message is logged, never the object).
 */
export function toolError(err: unknown, requestId: string): ToolCallResult {
  let e: ApiError;
  if (isApiError(err)) {
    e = err;
  } else {
    console.error("[mcp] tool failed", requestId, err instanceof Error ? err.message : "");
    e = new ApiError("internal_error", { request_id: requestId });
  }
  const hint = TOOL_HINTS[e.code];
  const error: Record<string, unknown> = { code: e.code, message: e.message };
  if (e.code !== "internal_error" && e.details !== undefined) error.details = e.details;
  if (hint) error.tool_hint = hint;
  return {
    content: [{ type: "text", text: capText(`Error ${e.code}: ${e.message}${hint ? `\n${hint}` : ""}`) }],
    structuredContent: { error },
    isError: true,
  };
}

export function jsonRpcErrorResponse(
  status: number,
  code: number,
  message: string,
  data?: Record<string, unknown>,
  headers?: Record<string, string>,
): Response {
  return new Response(JSON.stringify({ jsonrpc: "2.0", id: null, error: { code, message, ...(data ? { data } : {}) } }), {
    status,
    headers: { "content-type": "application/json", ...headers },
  });
}
