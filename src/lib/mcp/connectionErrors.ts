// Tool errors for an AI app that signed in. Same codes and details as for an API key; only the words
// change, because "create a new key" is no help to someone who has none.
import { isApiError, type ApiErrorCode } from "@/lib/apiV1/errors";
import type { Actor } from "@/lib/auth/actor";
import { toolError } from "./errors";
import { capText } from "./result";
import type { ToolCallResult } from "./types";

const CHANGE_ACCESS = "The person can change this connection's access on the Clip Dash website, under Settings → AI & API.";

const WORDS: Partial<Record<ApiErrorCode, { message?: (d: Record<string, unknown>) => string; hint?: string }>> = {
  forbidden_mode: { message: (d) => `This connection is read only, so it cannot ${d.action}.`, hint: CHANGE_ACCESS },
  account_not_allowed: { message: (d) => `Account ${d.account_id} is not available to this connection.`, hint: `list_accounts returns the account ids this connection can use. ${CHANGE_ACCESS}` },
  access_paused: { message: () => "Clip Dash is paused for this workspace. The workspace owner can restore it on the Clip Dash website; this connection works again as soon as that is done." },
  api_access_disabled: { message: () => "AI & API is not turned on for this workspace. It is in limited preview; contact Clip Dash support to ask for access." },
};

const reword = (text: string) =>
  text.replace(/\b([Tt])his key('s)?\b/g, "$1his connection$2").replace(/\ba key with mode\b/g, "a connection with mode").replace(/\bAPI access for\b/g, "Access for");

/** The same for problems that are part of a normal answer (validate_post, box_submit). */
export const issuesFor = <T extends { message: string }>(actor: Actor, issues: T[]): T[] =>
  actor.kind === "oauth" ? issues.map((i) => ({ ...i, message: reword(i.message) })) : issues;

export function connectionToolError(err: unknown, requestId: string): ToolCallResult {
  const base = toolError(err, requestId);
  const error = (base.structuredContent as { error: { code: ApiErrorCode; message: string; tool_hint?: string } }).error;
  const words = WORDS[error.code];
  const details = (isApiError(err) ? err.details : undefined) ?? {};
  const message = words?.message ? words.message(details) : reword(error.message);
  const hint = words?.hint ?? (error.tool_hint && reword(error.tool_hint));
  return {
    ...base,
    content: [{ type: "text", text: capText(`Error ${error.code}: ${message}${hint ? `\n${hint}` : ""}`) }],
    structuredContent: { error: { ...error, message, ...(hint ? { tool_hint: hint } : {}) } },
  };
}
