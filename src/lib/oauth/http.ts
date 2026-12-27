// Small pieces the sign-in routes share.
import { NextResponse } from "next/server";
import { siteUrl } from "@/lib/apiV1/urls";
import { webActorFrom, type WebActor } from "@/lib/auth/actor";
import { getTeamContext } from "@/lib/teamAuth";
import { signInEnabled } from "./config";

const NO_STORE = { "Cache-Control": "no-store", Pragma: "no-cache" };

/** What every sign-in address answers while the feature is off. */
export const notFound = (): Response => new Response("Not found", { status: 404, headers: { "content-type": "text/plain; charset=utf-8", ...NO_STORE } });

export const noStoreJson = (body: unknown, status = 200, headers: Record<string, string> = {}): Response =>
  NextResponse.json(body, { status, headers: { ...NO_STORE, ...headers } });

/** An error in the shape OAuth apps read (RFC 6749, 5.2). */
export const oauthError = (error: string, description: string, status = 400, headers: Record<string, string> = {}): Response =>
  noStoreJson({ error, error_description: description }, status, headers);

export const clientIp = (req: Request): string => `ip:${req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "unknown"}`;

/** The body as text, read no further than `max` bytes; null when it is longer. */
export async function readTextCapped(req: Request, max: number): Promise<string | null> {
  if (Number(req.headers.get("content-length") ?? "0") > max) return null;
  if (!req.body) return "";
  const reader = req.body.getReader();
  const parts: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > max) {
      await reader.cancel().catch(() => {});
      return null;
    }
    parts.push(value);
  }
  return Buffer.concat(parts).toString("utf8");
}

const mediaType = (req: Request) => (req.headers.get("content-type") ?? "").split(";")[0].trim().toLowerCase();
export const isJson = (req: Request): boolean => mediaType(req) === "application/json";
export const isForm = (req: Request): boolean => mediaType(req) === "application/x-www-form-urlencoded";

/** A form's fields; null when one is sent twice (OAuth forbids it, and two readers could disagree on which counts). */
export function singleValues(params: URLSearchParams): Record<string, string> | null {
  const out: Record<string, string> = Object.create(null);
  for (const [k, v] of params) {
    if (k in out) return null;
    out[k] = v;
  }
  return out;
}

export function isOwnOrigin(req: Request): boolean {
  try {
    return new URL(req.headers.get("origin") ?? "").origin === new URL(siteUrl()).origin;
  } catch {
    return false;
  }
}

/** A refusal with a sentence for the person, in the website's error shape ({ ok: false, error: { code, message } }). */
export class PageError extends Error {
  readonly code: string;
  readonly status: number;
  constructor(code: string, message: string, status = 400) {
    super(message);
    this.name = "PageError";
    this.code = code;
    this.status = status;
  }
}

type PageHandler<P> = (ctx: { req: Request; web: WebActor; params: P; body: Record<string, unknown> }) => Promise<unknown>;
const MAX_PAGE_BODY = 32_768;

/**
 * A route our own pages call, signed in with the website's session in the Authorization header
 * (getTeamContext refuses API keys and AI apps' tokens). Never by cookie, and anything that changes
 * something must also come from our own site and be JSON: another site cannot do either.
 */
export function pageRoute<P extends Record<string, string> = Record<string, never>>(handler: PageHandler<P>) {
  return async (req: Request, ctx?: { params: Promise<P> }): Promise<Response> => {
    if (!signInEnabled()) return notFound();
    try {
      let body: Record<string, unknown> = {};
      if (req.method !== "GET" && !isOwnOrigin(req)) throw new PageError("wrong_origin", "This request did not come from ClipDash.", 403);
      if (req.method === "POST" || req.method === "PATCH") {
        const text = isJson(req) ? await readTextCapped(req, MAX_PAGE_BODY) : null;
        let parsed: unknown = null;
        try {
          parsed = text === null ? null : JSON.parse(text);
        } catch {
          // Refused below.
        }
        if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) throw new PageError("bad_request", "That request could not be read. Reload the page and try again.");
        body = parsed as Record<string, unknown>;
      }
      const auth = await getTeamContext(req);
      if (!auth.ok) return auth.error;
      const data = await handler({ req, web: webActorFrom(req, auth.ctx), params: await ctx?.params ?? ({} as P), body });
      return noStoreJson({ ok: true, data });
    } catch (err) {
      // By name: tests load modules in separate sandboxes, where instanceof does not hold.
      const e = err as PageError;
      if (e?.name === "PageError") return noStoreJson({ ok: false, error: { code: e.code, message: e.message } }, e.status);
      console.error("[oauth] page route failed", err instanceof Error ? err.message : "");
      return noStoreJson({ ok: false, error: { code: "internal_error", message: "Something went wrong on our side. Please try again." } }, 500);
    }
  };
}
