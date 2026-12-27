import { z } from "zod";
import { ApiError, type Issue } from "./errors";

export type { Issue };

/** The one uuid check for ids from callers (Postgres refuses a malformed uuid with an error, not "no rows"). */
export function isUuid(value: unknown): value is string {
  return typeof value === "string" && z.uuid().safeParse(value).success;
}

/** One Issue per zod problem; the path is dotted ("targets.0.account_id"), or "body" for the value itself. */
export function zodIssues(error: z.ZodError): Issue[] {
  return error.issues.map((issue) => ({
    code: issue.code,
    message: issue.message,
    path: issue.path.map(String).join(".") || "body",
  }));
}

function validationFailed(issues: Issue[]): ApiError {
  const first = issues[0];
  return new ApiError("validation_failed", { first_issue: `${first.path}: ${first.message}`, issues });
}

/** A validation_failed error for one problem found outside a zod schema (services, cursors). */
export function validationError(path: string, message: string, code = "custom"): ApiError {
  return validationFailed([{ code, message, path }]);
}

/** Validates a plain value (request bodies, query objects, MCP tool arguments); throws validation_failed. */
export function parseValue<S extends z.ZodType>(schema: S, value: unknown): z.infer<S> {
  const result = schema.safeParse(value);
  if (!result.success) throw validationFailed(zodIssues(result.error));
  return result.data;
}

export const MAX_JSON_BODY_CHARS = 1_000_000;

/** `emptyAs`: what an empty body means, for a route whose body is optional. */
export async function parseJson<S extends z.ZodType>(req: Request, schema: S, { emptyAs }: { emptyAs?: unknown } = {}): Promise<z.infer<S>> {
  const text = await req.text();
  if (emptyAs !== undefined && text.trim() === "") return parseValue(schema, emptyAs);
  if (text.length > MAX_JSON_BODY_CHARS) {
    throw validationFailed([{ code: "too_big", message: `must be at most ${MAX_JSON_BODY_CHARS.toLocaleString("en-US")} characters`, path: "body" }]);
  }
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    throw validationFailed([{ code: "invalid_json", message: "must be valid JSON", path: "body" }]);
  }
  return parseValue(schema, value);
}

/**
 * A "+" left unencoded in a query string arrives as a space, so "…T10:00:00+05:00" reads as
 * "…T10:00:00 05:00". A space right before an hh:mm offset at the end of a date-time is put back as "+".
 */
const SPACED_OFFSET = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?) (\d{2}:\d{2})$/;
const restorePlus = (value: string) => value.replace(SPACED_OFFSET, "$1+$2");

/** Query parameters as an object; an empty value (`?limit=`) counts as absent. */
export function parseQuery<S extends z.ZodType>(req: Request, schema: S): z.infer<S> {
  const params = [...new URL(req.url).searchParams].filter(([, value]) => value !== "").map(([key, value]) => [key, restorePlus(value)]);
  return parseValue(schema, Object.fromEntries(params));
}
