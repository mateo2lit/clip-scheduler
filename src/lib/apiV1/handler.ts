// Route wrappers for /api/v1. Every response is the v1 envelope with X-Request-Id; authenticated
// responses also carry X-RateLimit-*; 429 and 503 add Retry-After. 429s are not audit-logged.
// Write every v1 route as `export const METHOD = apiRoute(...)` (the openapi route scan relies on it),
// and export every other method as `methodNotAllowed([...])`.
import { randomUUID } from "node:crypto";
import { resolveActor, actorKey, requestMeta, webActorFrom, type Actor, type RequestMeta, type WebActor } from "@/lib/auth/actor";
import { getTeamContext } from "@/lib/teamAuth";
import { rateLimit, enforce, type RateResult } from "@/lib/services/limits";
import { apiError, isApiError } from "./errors";
import { isApiEnabledForAnyone } from "./rollout";
import { ok, fail } from "./envelope";

export type HandlerResult = { data: unknown; status?: number; headers?: Record<string, string> };

type RouteFn<P> = (req: Request, ctx: { params: Promise<P> }) => Promise<Response>;

const RETRY_AFTER_UNAVAILABLE_SECONDS = 5;
const unixSeconds = (isoTime: string) => String(Math.floor(Date.parse(isoTime) / 1000));

/** X-RateLimit-* from the checked result with the lowest remaining; {} when there is none. */
export function rateHeaders(results: RateResult[]): Record<string, string> {
  const checked = results.filter((r) => !r.unchecked);
  if (checked.length === 0) return {};
  const r = checked.reduce((low, x) => (x.remaining < low.remaining ? x : low));
  return { "X-RateLimit-Limit": String(r.limit), "X-RateLimit-Remaining": String(r.remaining), "X-RateLimit-Reset": unixSeconds(r.resetAt) };
}

/** Any thrown value as an error envelope. A 429 reports the refusing bucket's limit; unknown errors become internal_error. */
function errorResponse(err: unknown, requestId: string, headers: Record<string, string>): Response {
  if (!isApiError(err)) {
    console.error("[api] unhandled error", requestId, err instanceof Error ? err.message : "");
    return fail(apiError("internal_error", { request_id: requestId }), { requestId, headers });
  }
  if (err.code === "rate_limited") {
    const d = err.details ?? {};
    const extra: Record<string, string> = { "Retry-After": String(d.retry_after ?? 60), "X-RateLimit-Limit": String(d.limit), "X-RateLimit-Remaining": "0" };
    if (typeof d.reset_at === "string") extra["X-RateLimit-Reset"] = unixSeconds(d.reset_at);
    return fail(err, { requestId, headers: { ...headers, ...extra } });
  }
  if (err.code === "rate_limit_unavailable") {
    return fail(err, { requestId, headers: { ...headers, "Retry-After": String(RETRY_AFTER_UNAVAILABLE_SECONDS) } });
  }
  return fail(err, { requestId, headers });
}

const READ_METHODS = new Set(["GET", "HEAD"]);

/**
 * An API-key route: resolves the actor on the "rest" channel, counts the request against `all`
 * (and `write` for writes), then runs the handler. Refusals stop before the handler. A request is
 * a write unless its method is GET/HEAD, or the route declares `write: false`; `write: true`
 * makes any method a write.
 */
export function apiRoute<P extends Record<string, string> = Record<string, never>>(
  opts: { write?: boolean },
  handler: (ctx: { req: Request; actor: Actor; params: P; requestId: string }) => Promise<HandlerResult>,
): RouteFn<P> {
  return async (req, ctx) => {
    const requestId = randomUUID();
    const results: RateResult[] = [];
    try {
      const actor: Actor = { ...(await resolveActor(req, "rest")), requestId };
      const key = actorKey(actor);
      const all = await rateLimit(key, "all");
      results.push(all);
      enforce(all, "all");
      const isWrite = opts.write ?? !READ_METHODS.has(req.method.toUpperCase());
      if (isWrite) {
        const write = await rateLimit(key, "write");
        results.push(write);
        enforce(write, "write");
      }
      const out = await handler({ req, actor, params: await ctx?.params ?? ({} as P), requestId });
      return ok(out.data, { status: out.status, requestId, headers: { ...rateHeaders(results), ...out.headers } });
    } catch (err) {
      return errorResponse(err, requestId, rateHeaders(results));
    }
  };
}

/** Every method a v1 route file answers (its own, or 405). */
export const ROUTE_METHODS = ["GET", "POST", "PUT", "PATCH", "DELETE"] as const;

/**
 * A method the route does not serve: the v1 envelope with 405 method_not_allowed, an Allow header and
 * X-Request-Id (Next.js would otherwise answer with an empty 405). Like the catch-all, it answers
 * api_access_disabled while no team has API access.
 */
export function methodNotAllowed(allowed: ReadonlyArray<(typeof ROUTE_METHODS)[number]>): RouteFn<Record<string, string>> {
  const allow = allowed.join(", ");
  return async (req) => {
    const requestId = randomUUID();
    if (!isApiEnabledForAnyone()) return errorResponse(apiError("api_access_disabled"), requestId, {});
    return errorResponse(apiError("method_not_allowed", { method: req.method.toUpperCase(), allowed: allow }), requestId, { Allow: allow });
  };
}

/**
 * A website route signed in with a Supabase session (getTeamContext); API keys are refused there.
 * A sign-in failure returns getTeamContext's own response unchanged (the website's shape); the
 * route's own errors use the v1 error envelope. No rate limits.
 */
export function sessionRoute<P extends Record<string, string> = Record<string, never>>(
  handler: (ctx: { req: Request; web: WebActor; params: P; requestId: string }) => Promise<HandlerResult>,
): RouteFn<P> {
  return async (req, ctx) => {
    const requestId = randomUUID();
    try {
      const auth = await getTeamContext(req);
      if (!auth.ok) return auth.error;
      const web: WebActor = { ...webActorFrom(req, auth.ctx), requestId };
      const out = await handler({ req, web, params: await ctx?.params ?? ({} as P), requestId });
      return ok(out.data, { status: out.status, requestId, headers: out.headers });
    } catch (err) {
      return errorResponse(err, requestId, {});
    }
  };
}

/**
 * A route without an API key (drop page endpoints). No actor and no rate limits: callers limit
 * themselves. Refuses everything with api_access_disabled while no team has API access.
 */
export function publicRoute<P extends Record<string, string | string[] | undefined> = Record<string, never>>(
  handler: (ctx: { req: Request; params: P; requestId: string; meta: RequestMeta }) => Promise<HandlerResult>,
): RouteFn<P> {
  return async (req, ctx) => {
    const requestId = randomUUID();
    try {
      if (!isApiEnabledForAnyone()) throw apiError("api_access_disabled");
      const meta = requestMeta(req, requestId, "rest");
      const out = await handler({ req, params: await ctx?.params ?? ({} as P), requestId, meta });
      return ok(out.data, { status: out.status, requestId, headers: out.headers });
    } catch (err) {
      return errorResponse(err, requestId, {});
    }
  };
}
