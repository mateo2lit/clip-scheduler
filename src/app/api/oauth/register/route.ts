// Dynamic client registration (RFC 7591), for apps that have no metadata document or don't use it.
// Only for the apps in src/lib/oauth/knownApps.ts. Nothing the app says about itself is kept or shown.
import { registerClient } from "@/lib/oauth/clients";
import { signInEnabled } from "@/lib/oauth/config";
import { clientIp, isJson, noStoreJson, notFound, oauthError, readTextCapped } from "@/lib/oauth/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MAX_BODY = 16_384;

export async function POST(req: Request): Promise<Response> {
  if (!signInEnabled()) return notFound();
  try {
    const text = isJson(req) ? await readTextCapped(req, MAX_BODY) : null;
    let body: unknown = null;
    try {
      body = text === null ? null : JSON.parse(text);
    } catch {
      // Refused below.
    }
    if (typeof body !== "object" || body === null) return oauthError("invalid_client_metadata", "Send one JSON object of at most 16 KB.");
    const uris = (body as { redirect_uris?: unknown }).redirect_uris;
    if (!Array.isArray(uris) || uris.length === 0 || uris.length > 10 || !uris.every((u) => typeof u === "string" && u.length <= 1000)) {
      return oauthError("invalid_redirect_uri", "redirect_uris must list 1 to 10 addresses.");
    }
    const r = await registerClient(uris, clientIp(req));
    if (!r.ok && r.reason === "busy") return oauthError("temporarily_unavailable", "Too many registrations. Try again later.", 429, { "Retry-After": String(r.retryAfter ?? 60) });
    if (!r.ok) return oauthError("invalid_redirect_uri", "These return addresses do not belong to an app Clip Dash supports. An API key works with any app.");
    return noStoreJson({
      client_id: r.clientId,
      client_name: r.name,
      redirect_uris: r.redirectUris,
      grant_types: ["authorization_code", "refresh_token"],
      response_types: ["code"],
      token_endpoint_auth_method: "none",
    }, 201);
  } catch (err) {
    console.error("[oauth] register route failed", err instanceof Error ? err.message : "");
    return oauthError("server_error", "Something went wrong. Try again.", 500);
  }
}
