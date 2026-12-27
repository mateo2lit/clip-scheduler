// Audit log for the API and the key/approval pages (table api_audit_log, kept 90 days; ai_consent rows are kept).
// Never stores or logs a key, a key hash or a token.
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { MAX_PAGE_LIMIT, keysetPage } from "@/lib/apiV1/cursor";
import type { Page } from "@/lib/apiV1/responses";
import type { Actor, WebActor } from "@/lib/auth/actor";
import { appNames } from "@/lib/oauth/appNames";

export type AuditAction =
  | "request_denied"
  | "connection_created"
  | "connection_updated"
  | "connection_revoked"
  | "connection_token_reuse"
  | "connection_code_reuse"
  | "ai_consent"
  | "key_created"
  | "key_updated"
  | "key_revoked"
  | "upload_ticket_created"
  | "upload_completed"
  | "upload_rejected"
  | "post_created"
  | "post_updated"
  | "post_cancelled"
  | "post_retried"
  | "group_approved"
  | "group_rejected"
  | "group_expired"
  | "group_stopped"
  | "approval_denied";

export type AuditEntry = {
  teamId: string;
  userId?: string | null;
  actorKind: "api_key" | "oauth" | "web" | "system";
  keyId?: string | null;
  clientId?: string | null;
  connectionId?: string | null; // written only when set, so nothing names the column before its migration has run
  action: AuditAction;
  targetType?: "api_key" | "oauth_connection" | "upload" | "post" | "post_group" | "request" | null;
  targetId?: string | null;
  outcome: "ok" | "denied" | "error";
  detail?: string | null;
  ip?: string | null;
  userAgent?: string | null;
  channel?: "rest" | "mcp" | null; // stored in api_audit_log.channel; null = website or nightly worker
};

export type AuditView = {
  id: string;
  at: string;
  action: AuditAction;
  outcome: string;
  target_type: string | null;
  target_id: string | null;
  key_name: string | null;
  detail: string | null;
  channel: "rest" | "mcp" | null;
};

/** Writes one row, or throws. For a record the request must not succeed without (ai_consent). */
export async function writeAudit(entry: AuditEntry): Promise<void> {
  const { error } = await supabaseAdmin.from("api_audit_log").insert({
    team_id: entry.teamId,
    user_id: entry.userId ?? null,
    actor_kind: entry.actorKind,
    key_id: entry.keyId ?? null,
    client_id: entry.clientId ?? null,
    ...(entry.connectionId ? { connection_id: entry.connectionId } : {}),
    action: entry.action,
    target_type: entry.targetType ?? null,
    target_id: entry.targetId ?? null,
    outcome: entry.outcome,
    detail: entry.detail ?? null,
    channel: entry.channel ?? null,
    ip: entry.ip ?? null,
    user_agent: entry.userAgent ?? null,
  });
  if (error) throw new Error(`audit write failed: ${error.code ?? ""}`.trim());
}

/** Writes one row. Never throws: a failed audit write must not fail the request it describes. */
export async function audit(entry: AuditEntry): Promise<void> {
  try {
    await writeAudit(entry);
  } catch (e) {
    console.error("[api-audit] write failed", e instanceof Error ? e.message : "");
  }
}

/** The entry for something `actor` did. keyId/clientId only for API actors; channel = actor.channel ?? null. */
export function auditEntryFor(
  actor: Actor | WebActor,
  action: AuditAction,
  outcome: AuditEntry["outcome"],
  target?: { type: NonNullable<AuditEntry["targetType"]>; id: string } | null,
  detail?: string | null,
): AuditEntry {
  return {
    teamId: actor.teamId,
    userId: actor.userId,
    actorKind: actor.kind,
    keyId: actor.kind === "web" ? null : (actor.keyId ?? null),
    clientId: actor.kind === "web" ? null : (actor.clientId ?? null),
    ...(actor.kind !== "web" && actor.connectionId ? { connectionId: actor.connectionId } : {}),
    action,
    targetType: target?.type ?? null,
    targetId: target?.id ?? null,
    outcome,
    detail: detail ?? null,
    ip: actor.ip,
    userAgent: actor.userAgent,
    channel: actor.channel ?? null,
  };
}

type AuditRow = {
  id: string;
  created_at: string;
  key_id: string | null;
  client_id: string | null;
  actor_kind: string;
  action: AuditAction;
  outcome: string;
  target_type: string | null;
  target_id: string | null;
  detail: string | null;
  channel: "rest" | "mcp" | null;
};
const AUDIT_COLUMNS = "id, created_at, key_id, client_id, actor_kind, action, outcome, target_type, target_id, detail, channel";

/**
 * The team's activity, newest first: owners and admins see every event, members only their own.
 * `before` is the opaque next_cursor of the previous page. limit: missing or not a number = 50,
 * below 1 = 1, above 100 = 100, fractions are truncated.
 */
export async function listAudit(web: WebActor, query: { before?: string; limit?: number }): Promise<Page<AuditView, "events">> {
  const asked = query.limit !== undefined && Number.isFinite(query.limit) ? Math.trunc(query.limit) : 50;
  const limit = Math.min(Math.max(asked, 1), MAX_PAGE_LIMIT);
  const teamWide = web.role === "owner" || web.role === "admin";
  const base = () => {
    const q = supabaseAdmin.from("api_audit_log").select(AUDIT_COLUMNS).eq("team_id", web.teamId);
    return teamWide ? q : q.eq("user_id", web.userId);
  };
  const { rows, next_cursor } = await keysetPage<AuditRow>(base, { limit, cursor: query.before ?? null, field: "before" });

  const keyIds = [...new Set(rows.map((r) => r.key_id).filter((k): k is string => !!k))];
  const names = new Map<string, string>();
  if (keyIds.length > 0) {
    const { data, error } = await supabaseAdmin.from("api_keys").select("id, name").eq("team_id", web.teamId).in("id", keyIds);
    if (error) throw new Error(`audit key names failed: ${error.message}`);
    for (const k of data ?? []) names.set(k.id, k.name);
  }

  // What a connected app did itself shows its name (20261209_api_v1.sql already has client_id).
  const appOf = (r: AuditRow) => (r.actor_kind === "oauth" ? r.client_id : null);
  const apps = await appNames(rows.map(appOf));

  return {
    events: rows.map((r) => ({
      id: r.id,
      at: new Date(r.created_at).toISOString(),
      action: r.action,
      outcome: r.outcome,
      target_type: r.target_type ?? null,
      target_id: r.target_id ?? null,
      key_name: r.key_id ? (names.get(r.key_id) ?? null) : (apps.get(appOf(r) ?? "") ?? null),
      detail: r.detail ?? null,
      channel: r.channel ?? null,
    })),
    next_cursor,
  };
}
