// Turns an AI app's access token (cd_oat_…) into the same Actor an API key gives, for /api/mcp only:
// the tokens are issued for that address, so /api/v1 and the website refuse them. Everything about
// approval, limits and accounts then works exactly as it does for a key.
import { randomUUID } from "node:crypto";
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { apiError, isApiError, type ApiErrorCode } from "@/lib/apiV1/errors";
import { checkKeyStanding, requestMeta, type Actor, type ActorMode } from "@/lib/auth/actor";
import { audit } from "@/lib/services/audit";
import { rateLimit } from "@/lib/services/limits";
import { resourceUrl } from "./config";
import { CONNECTION_COLUMNS, revokeOne, type ConnectionRow } from "./connections";
import { dbFailure } from "./db";
import { ACCESS_FORMAT, sha256 } from "./tokens";

type AccessRow = {
  connection_id: string;
  team_id: string;
  user_id: string;
  client_id: string;
  client_name: string;
  mode: ActorMode;
  allowed_account_ids: string[];
  resource: string;
  token_expires_at: string;
  connection_expires_at: string;
  revoked_at: string | null;
  client_blocked: boolean;
};

const unauthorized = (reason: "invalid" | "expired" | "revoked") => apiError("unauthorized", { reason });

async function noteDenial(row: AccessRow, meta: { ip: string | null; userAgent: string | null }, detail: string): Promise<void> {
  try {
    // A refused app can try again in a loop: at most a few rows an hour, as for keys.
    const r = await rateLimit(`oauth:${row.connection_id}`, "denied_audit");
    if (!r.allowed || r.unchecked) return;
  } catch {
    return;
  }
  await audit({
    teamId: row.team_id, userId: row.user_id, actorKind: "oauth", clientId: row.client_id, connectionId: row.connection_id,
    action: "request_denied", targetType: "request", outcome: "denied", detail, ip: meta.ip, userAgent: meta.userAgent, channel: "mcp",
  });
}

/**
 * Throws ApiError: `unauthorized` when a new sign-in is the answer (unknown, expired, disconnected,
 * blocked app, no longer in the workspace), and the usual codes when it is not (paused, not enabled).
 * Database errors throw plain Errors.
 */
export async function connectionActor(req: Request, token: string): Promise<Actor> {
  const meta = requestMeta(req, randomUUID(), "mcp");
  if (!ACCESS_FORMAT.test(token)) throw unauthorized("invalid");
  const { data, error } = await supabaseAdmin.rpc("oauth_access", { p_access_hash: sha256(token) });
  if (error) throw dbFailure("oauth token check", error);
  const row = (Array.isArray(data) ? data[0] : data) as AccessRow | undefined;
  if (!row || row.resource !== resourceUrl()) throw unauthorized("invalid");
  if (!(Date.parse(row.token_expires_at) > Date.now())) throw unauthorized("expired"); // every hour, so not worth a row
  if (row.client_blocked) {
    await noteDenial(row, meta, "app_blocked");
    throw unauthorized("revoked");
  }

  const standing = await checkKeyStanding({ team_id: row.team_id, user_id: row.user_id, expires_at: row.connection_expires_at, revoked_at: row.revoked_at });
  if (!standing.ok) {
    await noteDenial(row, meta, standing.detail.replace(/^key_/, "connection_"));
    if (standing.code === "team_access_removed") {
      const found = await supabaseAdmin.from("oauth_connections").select(CONNECTION_COLUMNS).eq("id", row.connection_id).maybeSingle<ConnectionRow>();
      if (found.data) await revokeOne(found.data, "left_team", { kind: "system" });
      throw unauthorized("revoked");
    }
    throw apiError(standing.code, standing.details);
  }
  return {
    ...meta,
    kind: "oauth",
    userId: row.user_id,
    teamId: row.team_id,
    role: standing.role,
    clientId: row.client_id,
    connectionId: row.connection_id,
    keyName: row.client_name,
    keyExpiresAt: new Date(row.connection_expires_at).toISOString(),
    mode: row.mode === "prepare" || row.mode === "auto" ? row.mode : "read",
    allowedAccountIds: Array.isArray(row.allowed_account_ids) ? [...row.allowed_account_ids] : [], // never "all"
    plan: standing.team.plan === "team" ? "team" : "creator",
  };
}

const SIGN_IN_AGAIN: readonly ApiErrorCode[] = ["unauthorized"];

/**
 * The door of /api/mcp for these tokens. A token that needs a new sign-in must fail as an HTTP 401
 * (`refused`: apps ignore anything softer). Every other refusal passes the door and comes back from
 * the tool as an error with an explanation: signing in again would not help, and would loop.
 */
export async function connectionDoor(req: Request, token: string): Promise<{ refused: string } | { getActor: () => Promise<Actor> }> {
  try {
    const actor = await connectionActor(req, token);
    return { getActor: async () => actor };
  } catch (err) {
    if (!isApiError(err)) throw err;
    if (SIGN_IN_AGAIN.includes(err.code)) return { refused: String(err.details?.reason ?? "invalid") };
    return { getActor: async () => { throw err; } };
  }
}
