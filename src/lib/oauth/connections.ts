// Connected AI apps (table oauth_connections): reading one, and ending it. A connection that ended
// stops working on its next call; its unfinished uploads expire; its posts that would have gone out
// without approval go back to approval when they are due (services/claimApproval.ts); posts a person
// approved still go out.
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import type { WebActor } from "@/lib/auth/actor";
import { expireActorTickets } from "@/lib/services/actorTickets";
import { audit, type AuditEntry } from "@/lib/services/audit";
import { dbFailure, isMissingTable } from "./db";
import { tellAboutReuse } from "./emails";

export type RevokedReason = "user" | "admin" | "app" | "replaced" | "token_reuse" | "code_reuse" | "password_reset" | "left_team";

export type ConnectionRow = {
  id: string;
  team_id: string;
  user_id: string;
  client_id: string;
  client_name: string;
  redirect_host: string;
  mode: "read" | "prepare" | "auto";
  allowed_account_ids: string[];
  allow_chat_approval: boolean;
  activated_at: string | null;
  last_used_at: string | null;
  expires_at: string;
  revoked_at: string | null;
  created_at: string;
};
export const CONNECTION_COLUMNS =
  "id, team_id, user_id, client_id, client_name, redirect_host, mode, allowed_account_ids, allow_chat_approval, activated_at, last_used_at, expires_at, revoked_at, created_at";

/** The connection a token belongs to, whatever its state; null for an unknown token. */
export async function connectionByToken(tokenHash: string, kind?: "access" | "refresh"): Promise<ConnectionRow | null> {
  let q = supabaseAdmin.from("oauth_tokens").select("connection_id").eq("token_hash", tokenHash);
  if (kind) q = q.eq("kind", kind);
  const token = await q.maybeSingle<{ connection_id: string }>();
  if (token.error) throw dbFailure("oauth token lookup", token.error);
  if (!token.data) return null;
  const { data, error } = await supabaseAdmin.from("oauth_connections").select(CONNECTION_COLUMNS).eq("id", token.data.connection_id).maybeSingle<ConnectionRow>();
  if (error) throw dbFailure("oauth connection lookup", error);
  return data;
}

/** A connection that has not ended and whose app is not blocked; its person's standing is the caller's check. */
export async function liveConnection(id: string): Promise<ConnectionRow | null> {
  const { data, error } = await supabaseAdmin.from("oauth_connections").select(CONNECTION_COLUMNS).eq("id", id).is("revoked_at", null).maybeSingle<ConnectionRow>();
  if (error) throw dbFailure("oauth connection lookup", error);
  if (!data) return null;
  const app = await supabaseAdmin.from("oauth_clients").select("blocked_at").eq("client_id", data.client_id).maybeSingle<{ blocked_at: string | null }>();
  if (app.error) throw dbFailure("oauth client lookup", app.error);
  return app.data && !app.data.blocked_at ? data : null;
}

/** Who did it: the person on the website, the app itself, or our own checks. */
type By = { kind: "system" } | { kind: "oauth" } | WebActor;

const entry = (c: ConnectionRow, by: By, action: AuditEntry["action"], detail: string | null): AuditEntry => ({
  teamId: c.team_id,
  // The person whose connection it is, so it shows in their own activity whoever ended it.
  userId: c.user_id,
  actorKind: by.kind,
  clientId: c.client_id,
  connectionId: c.id,
  action,
  targetType: "oauth_connection",
  targetId: c.id,
  outcome: "ok",
  detail,
  ...("ip" in by ? { ip: by.ip, userAgent: by.userAgent } : {}),
  channel: by.kind === "oauth" ? "mcp" : null,
});

const REASON_TEXT: Record<RevokedReason, string> = {
  user: "disconnected in Settings",
  admin: "disconnected by a workspace owner or admin",
  app: "the app disconnected itself",
  replaced: "replaced by a newer sign-in",
  token_reuse: "an old token was used again",
  code_reuse: "a sign-in code was used twice",
  password_reset: "password was reset",
  left_team: "no longer in the workspace",
};

async function ended(rows: ConnectionRow[], reason: RevokedReason, by: By): Promise<void> {
  for (const c of rows) {
    await expireActorTickets(c.team_id, `oauth:${c.id}`);
    await audit(entry(c, by, "connection_revoked", `${c.client_name}: ${REASON_TEXT[reason]}`));
  }
}

const revocation = (reason: RevokedReason) =>
  supabaseAdmin.from("oauth_connections").update({ revoked_at: new Date().toISOString(), revoked_reason: reason }).is("revoked_at", null);

/** Ends one connection. False when it had already ended. */
export async function revokeOne(c: ConnectionRow, reason: RevokedReason, by: By): Promise<boolean> {
  const { data, error } = await revocation(reason).eq("id", c.id).select(CONNECTION_COLUMNS);
  if (error) throw dbFailure("oauth disconnect", error);
  await ended((data ?? []) as ConnectionRow[], reason, by);
  return (data ?? []).length === 1;
}

/** Ends every connection of a person, everywhere or in one workspace. Returns how many. */
export async function revokeAllOf(userId: string, reason: RevokedReason, by: By, teamId?: string): Promise<number> {
  let q = revocation(reason).eq("user_id", userId);
  if (teamId) q = q.eq("team_id", teamId);
  const { data, error } = await q.select(CONNECTION_COLUMNS);
  if (error) {
    if (isMissingTable(error)) return 0;
    throw dbFailure("oauth disconnect", error);
  }
  await ended((data ?? []) as ConnectionRow[], reason, by);
  return (data ?? []).length;
}

/**
 * For the workspace pages, after someone left or was removed. Never throws, and does nothing on a
 * database without the sign-in tables: every call also checks the membership, so a miss here is caught there.
 */
export async function revokeForFormerMember(teamId: string, userId: string): Promise<void> {
  try {
    await revokeAllOf(userId, "left_team", { kind: "system" }, teamId);
  } catch (e) {
    console.error("[oauth] a former member's apps were not disconnected", e instanceof Error ? e.message : "");
  }
}

/** A stolen code or token: the database has just ended the connection (it says so once). Write it down and tell the person. */
export async function noteReuse(connectionId: string, what: "token_reuse" | "code_reuse"): Promise<void> {
  try {
    const action = what === "token_reuse" ? "connection_token_reuse" : "connection_code_reuse";
    const { data, error } = await supabaseAdmin.from("oauth_connections").select(CONNECTION_COLUMNS).eq("id", connectionId).maybeSingle<ConnectionRow>();
    if (error || !data) return;
    await audit({ ...entry(data, { kind: "system" }, action, `${data.client_name}: ${REASON_TEXT[what]}, so it was disconnected`), outcome: "denied" });
    await expireActorTickets(data.team_id, `oauth:${data.id}`);
    await tellAboutReuse(data);
  } catch (e) {
    console.error("[oauth] reuse not written down", e instanceof Error ? e.message : "");
  }
}
