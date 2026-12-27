// One opened permission page: saved when an app sends someone here, read and answered once by the page.
// The page's address carries only a random id, so nothing from the app passes through the login, and a
// cookie ties the request to the browser that opened it.
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { siteUrl } from "@/lib/apiV1/urls";
import { LIFETIMES, SCOPE } from "./config";
import { randomSecret, sha256 } from "./tokens";

export const REQUEST_ID = /^[A-Za-z0-9_-]{43}$/;

export type SavedRequest = {
  request_hash: string;
  browser_hash: string;
  client_id: string;
  redirect_uri: string;
  state: string | null;
  expires_at: string;
  decided_at: string | null;
};
const REQUEST_COLUMNS = "request_hash, browser_hash, client_id, redirect_uri, state, expires_at, decided_at";

/** One cookie per request, so two sign-ins in two tabs do not disturb each other. */
const isHttps = () => siteUrl().startsWith("https:");
const cookieName = (id: string) => `${isHttps() ? "__Host-" : ""}cd_oauth_${id.slice(0, 8)}`;

export async function saveRequest(r: { clientId: string; redirectUri: string; state: string | null; challenge: string; resource: string }): Promise<{ id: string; cookie: string }> {
  const id = randomSecret();
  const browser = randomSecret();
  const { error } = await supabaseAdmin.from("oauth_requests").insert({
    request_hash: sha256(id),
    browser_hash: sha256(browser),
    client_id: r.clientId,
    redirect_uri: r.redirectUri,
    state: r.state,
    code_challenge: r.challenge,
    scope: SCOPE,
    resource: r.resource,
    expires_at: new Date(Date.now() + LIFETIMES.requestMinutes * 60_000).toISOString(),
  });
  if (error) throw new Error(`oauth request save failed: ${error.code ?? ""}`.trim());
  const cookie = `${cookieName(id)}=${browser}; Path=/; Max-Age=${LIFETIMES.requestMinutes * 60}; HttpOnly; SameSite=Lax${isHttps() ? "; Secure" : ""}`;
  return { id, cookie };
}

function browserSecret(req: Request, id: string): string | null {
  const name = cookieName(id);
  for (const part of (req.headers.get("cookie") ?? "").split(";")) {
    const eq = part.indexOf("=");
    if (eq !== -1 && part.slice(0, eq).trim() === name) return part.slice(eq + 1).trim();
  }
  return null;
}

/** The open request behind `id`, when this browser started it; null for anything else (never says why). */
export async function openRequest(req: Request, id: unknown): Promise<SavedRequest | null> {
  if (typeof id !== "string" || !REQUEST_ID.test(id)) return null;
  const secret = browserSecret(req, id);
  if (!secret) return null;
  const { data, error } = await supabaseAdmin
    .from("oauth_requests")
    .select(REQUEST_COLUMNS)
    .eq("request_hash", sha256(id))
    .eq("browser_hash", sha256(secret))
    .is("decided_at", null)
    .gt("expires_at", new Date().toISOString())
    .maybeSingle<SavedRequest>();
  if (error) throw new Error(`oauth request lookup failed: ${error.code ?? ""}`.trim());
  return data;
}

/** Answers the request with "no". False when someone answered it meanwhile. */
export async function declineRequest(r: SavedRequest): Promise<boolean> {
  const { data, error } = await supabaseAdmin
    .from("oauth_requests")
    .update({ decided_at: new Date().toISOString() })
    .eq("request_hash", r.request_hash)
    .eq("browser_hash", r.browser_hash)
    .is("decided_at", null)
    .select("request_hash");
  if (error) throw new Error(`oauth request update failed: ${error.code ?? ""}`.trim());
  return (data ?? []).length === 1;
}
