// Which app is asking. Two ways in: its client_id is the address of its published metadata document
// (preferred), or it registered itself before (cd_client_…). Both only for apps in KNOWN_APPS.
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { clientIdUrl, fetchDocument } from "./fetchDocument";
import { appByMetadata, matchRegistration, usableRedirects, type KnownApp } from "./knownApps";
import { signInLimit } from "./limits";
import { sha256 } from "./tokens";
import { loopbackAddress } from "./addresses";

export type OAuthClient = { clientId: string; appId: string; name: string; redirectUris: string[] };
export type ClientRefusal = "unknown_app" | "unsupported_app" | "blocked_app" | "app_unreachable" | "busy";
export type ClientResult = { ok: true; client: OAuthClient } | { ok: false; reason: ClientRefusal };

type ClientRow = { client_id: string; kind: string; name: string; redirect_uris: string[]; fetched_at: string | null; cache_until: string | null; blocked_at: string | null };
const CLIENT_COLUMNS = "client_id, kind, name, redirect_uris, fetched_at, cache_until, blocked_at";

const UNIQUE_VIOLATION = "23505";
const REGISTERED_ID = /^cd_client_[A-Za-z0-9_-]{22}$/;
const MINUTE = 60_000, DAY = 86_400_000;
/** A good copy of a document is used this long when the app's site cannot be reached. */
const STALE_COPY_MS = 7 * DAY;

async function readClient(clientId: string): Promise<ClientRow | null> {
  const { data, error } = await supabaseAdmin.from("oauth_clients").select(CLIENT_COLUMNS).eq("client_id", clientId).maybeSingle<ClientRow>();
  if (error) throw new Error(`oauth client lookup failed: ${error.code ?? ""}`.trim());
  return data;
}

/** Adds the row, or updates it when it is already there (two first sign-ins at once). Never touches blocked_at. */
async function saveClient(row: Omit<ClientRow, "blocked_at">): Promise<void> {
  const added = await supabaseAdmin.from("oauth_clients").insert(row);
  if (!added.error) return;
  if (added.error.code !== UNIQUE_VIOLATION) throw new Error(`oauth client save failed: ${added.error.code ?? ""}`.trim());
  const { client_id, ...values } = row;
  const changed = await supabaseAdmin.from("oauth_clients").update(values).eq("client_id", client_id);
  if (changed.error) throw new Error(`oauth client save failed: ${changed.error.code ?? ""}`.trim());
}

/** The server's own max-age, but at least 5 minutes and at most a day. */
function cacheMs(cacheControl: string | null): number {
  const seconds = /(?:^|[\s,])max-age=(\d{1,9})/i.exec(cacheControl ?? "")?.[1];
  return Math.min(Math.max(Number(seconds ?? 3600) * 1000, 5 * MINUTE), DAY);
}

const strings = (v: unknown): string[] | null => (Array.isArray(v) && v.every((x) => typeof x === "string") ? (v as string[]) : null);

/** The addresses an app may return to, from its document; null when the document is not one we can accept. */
export function redirectsFromDocument(app: KnownApp, clientId: string, json: unknown): string[] | null {
  if (typeof json !== "object" || json === null) return null;
  const d = json as Record<string, unknown>;
  if (d.client_id !== clientId || "client_secret" in d) return null;
  const uris = strings(d.redirect_uris);
  if (!uris || uris.length === 0 || uris.length > 20) return null;
  // No secrets here: the app must be willing to come without one. The list counts before the single value.
  const methods = strings(d.token_endpoint_auth_methods_supported) ?? [typeof d.token_endpoint_auth_method === "string" ? d.token_endpoint_auth_method : "none"];
  if (!methods.includes("none")) return null;
  const responses = d.response_types === undefined ? ["code"] : strings(d.response_types);
  if (!responses?.includes("code")) return null;
  const usable = usableRedirects(app, uris);
  return usable.length > 0 ? usable : null;
}

async function byDocument(app: KnownApp, clientId: string, url: URL): Promise<ClientResult> {
  const row = await readClient(clientId);
  if (row?.blocked_at) return { ok: false, reason: "blocked_app" };
  const known = (redirectUris: string[]): ClientResult => ({ ok: true, client: { clientId, appId: app.id, name: app.name, redirectUris } });
  const now = Date.now();
  if (row?.cache_until && Date.parse(row.cache_until) > now) return known(row.redirect_uris);

  const lastGood = () => (row?.fetched_at && Date.parse(row.fetched_at) > now - STALE_COPY_MS ? known(row.redirect_uris) : null);
  if (!(await signInLimit(`host:${url.host}`, "oauth_fetch")).allowed) return lastGood() ?? { ok: false, reason: "busy" };
  let fetched;
  try {
    fetched = await fetchDocument(url);
  } catch (e) {
    // Nothing about a failure is stored, so the next try asks again.
    console.error("[oauth] app document not read", app.id, e instanceof Error ? e.message : "");
    return lastGood() ?? { ok: false, reason: "app_unreachable" };
  }
  const redirectUris = redirectsFromDocument(app, clientId, fetched.json);
  if (!redirectUris) {
    // The app's site answered, with something we can't accept: an older copy no longer counts.
    console.error("[oauth] app document not accepted", app.id);
    return { ok: false, reason: "app_unreachable" };
  }
  await saveClient({
    client_id: clientId, kind: "cimd", name: app.name, redirect_uris: redirectUris,
    fetched_at: new Date(now).toISOString(), cache_until: new Date(now + cacheMs(fetched.cacheControl)).toISOString(),
  });
  return known(redirectUris);
}

export async function resolveClient(clientId: string | undefined): Promise<ClientResult> {
  if (!clientId) return { ok: false, reason: "unknown_app" };
  if (REGISTERED_ID.test(clientId)) {
    const row = await readClient(clientId);
    if (!row) return { ok: false, reason: "unknown_app" };
    if (row.blocked_at) return { ok: false, reason: "blocked_app" };
    // Checked against today's list, not the day it registered: an app taken off the list stops working.
    const match = matchRegistration(row.redirect_uris);
    return match ? { ok: true, client: { clientId, appId: match.app.id, name: match.app.name, redirectUris: match.redirectUris } } : { ok: false, reason: "unsupported_app" };
  }
  const url = clientIdUrl(clientId);
  if (!url) return { ok: false, reason: "unknown_app" };
  const app = appByMetadata(clientId);
  return app ? byDocument(app, clientId, url) : { ok: false, reason: "unsupported_app" };
}

/** For the token route: whether this client_id may still be used. Reads our row only, never the app's site. */
export async function clientState(clientId: string): Promise<"ok" | "unknown" | "blocked"> {
  const row = clientId.length <= 500 ? await readClient(clientId) : null;
  return !row ? "unknown" : row.blocked_at ? "blocked" : "ok";
}

export type Registration =
  | { ok: true; clientId: string; name: string; redirectUris: string[] }
  | { ok: false; reason: "redirects" | "busy"; retryAfter?: number };

/**
 * Registers an app that brings its own addresses. The same app with the same addresses always gets
 * the same client_id, made from them: there is no secret that could differ, one row serves everyone
 * who uses that app, and repeating a registration cannot fill the table. The port of an address on
 * the person's own computer does not count, because any port is accepted there.
 */
export async function registerClient(uris: string[], ip: string): Promise<Registration> {
  const match = uris.length <= 10 ? matchRegistration(uris) : null;
  if (!match) return { ok: false, reason: "redirects" };
  const stored = [...new Set(match.redirectUris.map((uri) => {
    const local = loopbackAddress(uri);
    return local ? `http://${local.host}${local.path}${local.query}` : uri;
  }))].sort();
  const clientId = `cd_client_${Buffer.from(sha256(JSON.stringify([match.app.id, stored])), "hex").toString("base64url").slice(0, 22)}`;
  const answer: Registration = { ok: true, clientId, name: match.app.name, redirectUris: match.redirectUris };
  if (await readClient(clientId)) return answer;

  const mine = await signInLimit(ip, "oauth_register");
  if (!mine.allowed) return { ok: false, reason: "busy", retryAfter: mine.retryAfter };
  const all = await signInLimit("all", match.perConnection ? "oauth_register_per_connection" : "oauth_register_all");
  if (!all.allowed) {
    console.error("[oauth] the daily number of new app registrations is used up", match.app.id);
    return { ok: false, reason: "busy", retryAfter: all.retryAfter };
  }
  await saveClient({ client_id: clientId, kind: "dcr", name: match.app.name, redirect_uris: stored, fetched_at: null, cache_until: null });
  return answer;
}
