import { NextResponse } from "next/server";
import type { ApiError } from "./errors";

type Opts = { requestId: string; headers?: Record<string, string> };

/** Success envelope: { ok: true, data }, with X-Request-Id. */
export function ok<T>(data: T, { status = 200, requestId, headers }: Opts & { status?: number }): Response {
  return NextResponse.json({ ok: true, data }, { status, headers: { "X-Request-Id": requestId, ...headers } });
}

/** Error envelope: { ok: false, error: { code, message, details? } }. internal_error never exposes details. */
export function fail(err: ApiError, { requestId, headers }: Opts): Response {
  const { code, message, details } = err;
  return NextResponse.json(
    { ok: false, error: { code, message, ...(details && code !== "internal_error" ? { details } : {}) } },
    { status: err.status, headers: { "X-Request-Id": requestId, ...headers } },
  );
}
