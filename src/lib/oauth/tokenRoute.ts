// POST /api/oauth/token: a code, or a refresh token, for a new pair of tokens. The database functions
// do the deciding under a lock (supabase/migrations/20261228000001_ai_app_sign_in.sql).
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { checkKeyStanding } from "@/lib/auth/actor";
import { clientState } from "./clients";
import { LIFETIMES, MAX_CONNECTIONS_PER_APP, ownResource, SCOPE } from "./config";
import { connectionByToken, noteReuse, revokeOne } from "./connections";
import { clientIp, isForm, noStoreJson, oauthError, readTextCapped, singleValues } from "./http";
import { signInLimit } from "./limits";
import { ACCESS_PREFIX, CODE_FORMAT, REFRESH_FORMAT, REFRESH_PREFIX, challengeOf, nextRefreshToken, randomSecret, sha256 } from "./tokens";

const MAX_BODY = 16_384;
const VERIFIER = /^[A-Za-z0-9._~-]{43,128}$/;

type Fields = Record<string, string>;

const tokens = (access: string, refresh: string): Response =>
  noStoreJson({ access_token: access, token_type: "Bearer", expires_in: LIFETIMES.accessSeconds, refresh_token: refresh, scope: SCOPE });

/** Counts a failed try. All of them sound the same to the app: never which part was wrong. */
async function refused(req: Request, error: string, description: string, status = 400): Promise<Response> {
  const limit = await signInLimit(clientIp(req), "oauth_token_bad");
  if (!limit.allowed) return oauthError("temporarily_unavailable", "Too many failed tries. Try again later.", 429, { "Retry-After": String(limit.retryAfter) });
  return oauthError(error, description, status);
}
const badGrant = (req: Request) => refused(req, "invalid_grant", "This sign-in is no longer valid. Connect Clip Dash again.");

async function call<T>(name: string, params: Record<string, unknown>): Promise<T> {
  const { data, error } = await supabaseAdmin.rpc(name, params);
  const row = (Array.isArray(data) ? data[0] : data) as T | undefined;
  if (error || !row) throw new Error(`${name} failed: ${error?.code ?? "no answer"}`);
  return row;
}

async function redeem(req: Request, f: Fields, resource: string): Promise<Response> {
  if (!CODE_FORMAT.test(f.code ?? "") || !VERIFIER.test(f.code_verifier ?? "")) return badGrant(req);
  const access = ACCESS_PREFIX + randomSecret();
  const refresh = REFRESH_PREFIX + randomSecret();
  const r = await call<{ result: string; connection_id: string | null }>("oauth_redeem_code", {
    p_code_hash: sha256(f.code),
    p_client_id: f.client_id,
    p_redirect_uri: f.redirect_uri ?? null, // OAuth 2.1 apps leave it out; when sent it must be the same
    p_challenge: challengeOf(f.code_verifier),
    p_resource: resource,
    p_access_hash: sha256(access),
    p_refresh_hash: sha256(refresh),
    p_access_seconds: LIFETIMES.accessSeconds,
    p_refresh_days: LIFETIMES.refreshDays,
    p_max_per_client: MAX_CONNECTIONS_PER_APP,
  });
  if (r.result === "ok") return tokens(access, refresh);
  if (r.result === "replayed" && r.connection_id) await noteReuse(r.connection_id, "code_reuse");
  return badGrant(req);
}

async function refresh(req: Request, f: Fields): Promise<Response> {
  const old = f.refresh_token ?? "";
  if (!REFRESH_FORMAT.test(old)) return badGrant(req);
  const connection = await connectionByToken(sha256(old), "refresh");
  // The database checks the app again under its lock; here it only decides whose standing to look at.
  if (!connection || connection.client_id !== f.client_id) return badGrant(req);
  const limit = await signInLimit(`oauth:${connection.id}`, "oauth_refresh");
  if (!limit.allowed) return oauthError("temporarily_unavailable", "Too many refreshes. Try again later.", 429, { "Retry-After": String(limit.retryAfter) });

  // Someone who left the workspace is disconnected. A lapsed plan is not a reason: each call explains itself.
  if (!connection.revoked_at) {
    const standing = await checkKeyStanding(connection);
    if (!standing.ok && standing.code === "team_access_removed") {
      await revokeOne(connection, "left_team", { kind: "system" });
      return badGrant(req);
    }
  }

  const access = ACCESS_PREFIX + randomSecret();
  const salt = randomSecret();
  const r = await call<{ result: string; connection_id: string | null; salt: string | null }>("oauth_refresh", {
    p_old_hash: sha256(old),
    p_client_id: f.client_id,
    p_new_hash: sha256(nextRefreshToken(old, salt)),
    p_salt: salt,
    p_access_hash: sha256(access),
    p_access_seconds: LIFETIMES.accessSeconds,
    p_refresh_days: LIFETIMES.refreshDays,
    p_grace_seconds: LIFETIMES.graceSeconds,
    p_lost_hours: LIFETIMES.lostAnswerHours,
  });
  if ((r.result === "ok" || r.result === "repeat") && r.salt) return tokens(access, nextRefreshToken(old, r.salt));
  if (r.result === "reused") await noteReuse(connection.id, "token_reuse");
  return badGrant(req);
}

export async function tokenRoute(req: Request): Promise<Response> {
  const text = isForm(req) ? await readTextCapped(req, MAX_BODY) : null;
  const f = text === null ? null : singleValues(new URLSearchParams(text));
  if (!f) return oauthError("invalid_request", "Send one application/x-www-form-urlencoded body, with each field once.");
  if (!f.client_id) return oauthError("invalid_request", "client_id is required.");
  if (f.grant_type !== "authorization_code" && f.grant_type !== "refresh_token") return oauthError("unsupported_grant_type", "Use authorization_code or refresh_token.");
  const resource = ownResource(f.resource);
  if (!resource) return oauthError("invalid_target", "resource is not this server.");
  if ((await clientState(f.client_id)) !== "ok") return refused(req, "invalid_client", "This app is not registered here.", 401);
  return f.grant_type === "authorization_code" ? redeem(req, f, resource) : refresh(req, f);
}

/** POST /api/oauth/revoke (RFC 7009): either token ends the whole connection. An unknown token is fine too. */
export async function revokeRoute(req: Request): Promise<Response> {
  const text = isForm(req) ? await readTextCapped(req, MAX_BODY) : null;
  const f = text === null ? null : singleValues(new URLSearchParams(text));
  if (!f?.token) return oauthError("invalid_request", "token is required.");
  const connection = f.token.length <= 200 ? await connectionByToken(sha256(f.token)) : null;
  if (connection && !connection.revoked_at && (f.client_id === undefined || f.client_id === connection.client_id)) {
    await revokeOne(connection, "app", { kind: "oauth" });
  }
  return new Response(null, { status: 200, headers: { "Cache-Control": "no-store" } });
}
