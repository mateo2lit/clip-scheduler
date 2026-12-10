// Audit log for the API and the key/approval pages (table api_audit_log, kept 90 days).
// Never stores or logs a key, a key hash or a token.
import { supabaseAdmin } from "@/lib/supabaseAdmin";

export type AuditAction =
  | "request_denied"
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
  | "approval_denied";

export type AuditEntry = {
  teamId: string;
  userId?: string | null;
  actorKind: "api_key" | "oauth" | "web" | "system";
  keyId?: string | null;
  clientId?: string | null;
  action: AuditAction;
  targetType?: "api_key" | "upload" | "post" | "post_group" | "request" | null;
  targetId?: string | null;
  outcome: "ok" | "denied" | "error";
  detail?: string | null;
  ip?: string | null;
  userAgent?: string | null;
  channel?: "rest" | "mcp" | null; // stored in api_audit_log.channel; null = website or nightly worker
};

export async function audit(entry: AuditEntry): Promise<void> {
  const { error } = await supabaseAdmin.from("api_audit_log").insert({
    team_id: entry.teamId,
    user_id: entry.userId ?? null,
    actor_kind: entry.actorKind,
    key_id: entry.keyId ?? null,
    client_id: entry.clientId ?? null,
    action: entry.action,
    target_type: entry.targetType ?? null,
    target_id: entry.targetId ?? null,
    outcome: entry.outcome,
    detail: entry.detail ?? null,
    channel: entry.channel ?? null,
    ip: entry.ip ?? null,
    user_agent: entry.userAgent ?? null,
  });
  if (error) console.error("[api-audit] write failed", error.code ?? "");
}
