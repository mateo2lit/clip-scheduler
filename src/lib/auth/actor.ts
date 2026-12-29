import { hasWorkspaceSeat } from "@/lib/memberAccess";
// Who is making a request: an API key (or, in Phase 2, an OAuth client) on /api/v1, or a
// signed-in website user on a session route. API keys are accepted only here; getTeamContext
// refuses them. Nothing in this file logs or stores a key or its hash.
import { randomUUID } from "node:crypto";
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { apiError, type ApiErrorCode } from "@/lib/apiV1/errors";
import { isApiEnabledForTeam } from "@/lib/apiV1/rollout";
import { hashApiKey } from "@/lib/services/apiKeys";
import { audit } from "@/lib/services/audit";
import { rateLimit } from "@/lib/services/limits";

export type ActorMode = "read" | "prepare" | "auto";

/** REST routes set channel "rest"; Phase 1b sets "mcp"; website actors leave it unset. */
export type RequestMeta = { ip: string | null; userAgent: string | null; requestId: string; channel?: "rest" | "mcp" };

export type Actor = RequestMeta & {
  kind: "api_key" | "oauth";
  userId: string;
  teamId: string;
  role: "owner" | "admin" | "member";
  keyId?: string; // api_key actors
  clientId?: string; // oauth actors: the AI app
  connectionId?: string; // oauth actors: the row in oauth_connections
  keyName: string | null;
  keyExpiresAt: string | null;
  mode: ActorMode;
  allowedAccountIds: string[] | null; // null = every account this user connected in this team
  plan: "creator" | "team";
};

export type WebActor = RequestMeta & { kind: "web"; userId: string; teamId: string; role: "owner" | "admin" | "member" };

type Role = WebActor["role"];
type KeyRow = {
  id: string;
  team_id: string;
  user_id: string;
  name: string | null;
  mode: string;
  allowed_account_ids: string[] | null;
  expires_at: string | null;
  last_used_at: string | null;
  revoked_at: string | null;
};

// Never key_hash: the lookup filters on it but never reads it back.
const KEY_COLUMNS = "id, team_id, user_id, name, mode, allowed_account_ids, expires_at, last_used_at, revoked_at";
const KEY_FORMAT = /^cd_live_[A-Za-z0-9_-]{43}$/;
const LAST_USED_EVERY_MS = 60_000;
const ACTIVE_STATUSES = ["trialing", "active"];

// Unknown values get the least privilege.
const toRole = (r: unknown): Role => (r === "owner" || r === "admin" ? r : "member");
const toMode = (m: unknown): ActorMode => (m === "prepare" || m === "auto" ? m : "read");

/** "key:<keyId>" for API keys; "oauth:<connectionId>" for connected AI apps (src/lib/oauth/connectionActor.ts). */
export function actorKey(actor: Actor): string {
  return actor.kind === "api_key" ? `key:${actor.keyId}` : `oauth:${actor.connectionId}`;
}

/** Throws forbidden_mode for read-only keys; `action` completes "it cannot …" ("create uploads"). */
export function requireMode(actor: Actor, action: string): void {
  if (actor.mode === "read") throw apiError("forbidden_mode", { action });
}

/** ip = first x-forwarded-for entry; channel only when given. */
export function requestMeta(req: Request, requestId: string, channel?: "rest" | "mcp"): RequestMeta {
  const ip = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || null;
  const userAgent = req.headers.get("user-agent") || null;
  return { ip, userAgent, requestId, ...(channel ? { channel } : {}) };
}

/** A signed-in website user, from getTeamContext's result. No channel. */
export function webActorFrom(req: Request, ctx: { userId: string; teamId: string; role: string }): WebActor {
  const { ip, userAgent, requestId } = requestMeta(req, randomUUID());
  return { kind: "web", userId: ctx.userId, teamId: ctx.teamId, role: toRole(ctx.role), ip, userAgent, requestId };
}

function bearerToken(req: Request): string {
  const header = req.headers.get("authorization") ?? "";
  const match = /^Bearer\s+(.+)$/i.exec(header.trim());
  return match ? match[1].trim() : "";
}

/** The fields of an api_keys row that decide whether the key may still act. */
export type KeyStandingInput = { team_id: string; user_id: string; expires_at: string | null; revoked_at: string | null };

export type KeyStanding =
  | { ok: true; role: Role; team: { name: string | null; plan: string | null; plan_status: string | null } }
  | { ok: false; detail: string; code: ApiErrorCode; details?: Record<string, unknown> };

/**
 * Whether a found key may still act, in this order: not revoked; not expired (an unparseable
 * expires_at counts as expired); its team is on the API access list; its user is still a member of
 * its team (role from that membership); the team's access is active. Used by resolveActor and by
 * the drop page, so a drop link dies with its key. Writes nothing; database errors throw plain
 * Errors (fail closed). `detail` is the audit detail resolveActor records for the refusal.
 */
export async function checkKeyStanding(key: KeyStandingInput, now: number = Date.now()): Promise<KeyStanding> {
  if (key.revoked_at) return { ok: false, detail: "key_revoked", code: "unauthorized", details: { reason: "revoked" } };
  if (key.expires_at && !(Date.parse(key.expires_at) > now)) {
    const parsed = Date.parse(key.expires_at);
    return {
      ok: false,
      detail: "key_expired",
      code: "unauthorized",
      details: { reason: "expired", expires_at: Number.isNaN(parsed) ? "an unknown date" : new Date(parsed).toISOString() },
    };
  }
  if (!isApiEnabledForTeam(key.team_id)) return { ok: false, detail: "api_access_disabled", code: "api_access_disabled" };

  const { data: member, error: memberErr } = await supabaseAdmin
    .from("team_members")
    .select("role")
    .eq("team_id", key.team_id)
    .eq("user_id", key.user_id)
    .maybeSingle<{ role: string }>();
  if (memberErr) throw new Error(`team membership lookup failed: ${memberErr.code ?? ""}`.trim());
  if (!member) return { ok: false, detail: "team_access_removed", code: "team_access_removed" };

  const { data: team, error: teamErr } = await supabaseAdmin
    .from("teams")
    .select("name, plan, plan_status")
    .eq("id", key.team_id)
    .maybeSingle<{ name: string | null; plan: string | null; plan_status: string | null }>();
  if (teamErr) throw new Error(`team lookup failed: ${teamErr.code ?? ""}`.trim());
  if (!team || !ACTIVE_STATUSES.includes(team.plan_status ?? "") || !hasWorkspaceSeat(member.role,team)) return { ok: false, detail: "access_paused", code: "access_paused" };

  return { ok: true, role: toRole(member.role), team };
}

/**
 * Turns `Authorization: Bearer cd_live_…` into an Actor, or throws ApiError. Checks, in order:
 * the key exists, is not revoked or expired, the team is on the API access list, the key's user
 * is still a member of the key's team (role from that membership), and the team's access is active.
 * Each refusal for a known key is audit-logged. Database errors throw plain Errors (fail closed).
 */
export async function resolveActor(req: Request, channel: "rest" | "mcp" = "rest"): Promise<Actor> {
  const meta = requestMeta(req, randomUUID(), channel);
  const token = bearerToken(req);
  if (!token) throw apiError("unauthorized", { reason: "missing" });
  if (token.startsWith("eyJ")) throw apiError("unauthorized", { reason: "web_session" });
  if (!KEY_FORMAT.test(token)) throw apiError("unauthorized", { reason: "invalid" });

  const { data: key, error: keyErr } = await supabaseAdmin
    .from("api_keys")
    .select(KEY_COLUMNS)
    .eq("key_hash", hashApiKey(token))
    .maybeSingle<KeyRow>();
  if (keyErr) throw new Error(`api key lookup failed: ${keyErr.code ?? ""}`.trim());
  if (!key) throw apiError("unauthorized", { reason: "invalid" });

  // A refused key can be retried in a loop, and rate limits only start after resolveActor succeeds,
  // so denial rows are capped per key (denied_audit bucket). Refused or unavailable → no row; the
  // caller's error is the same either way, and this bucket never produces a 429 or rate headers.
  const shouldAuditDenial = async (): Promise<boolean> => {
    try {
      const r = await rateLimit(`key:${key.id}`, "denied_audit");
      return r.allowed && !r.unchecked;
    } catch {
      return false;
    }
  };

  const deny = async (detail: string, code: ApiErrorCode, details?: Record<string, unknown>): Promise<never> => {
    if (await shouldAuditDenial()) await audit({
      teamId: key.team_id,
      userId: key.user_id,
      actorKind: "api_key",
      keyId: key.id,
      action: "request_denied",
      targetType: "request",
      outcome: "denied",
      detail,
      ip: meta.ip,
      userAgent: meta.userAgent,
      channel,
    });
    throw apiError(code, details);
  };

  const now = Date.now();
  const standing = await checkKeyStanding(key, now);
  if (!standing.ok) return deny(standing.detail, standing.code, standing.details);
  const { role, team } = standing;

  // Recorded at most once a minute, without waiting for it or failing the request on error.
  if (!key.last_used_at || Date.parse(key.last_used_at) < now - LAST_USED_EVERY_MS) {
    try {
      supabaseAdmin
        .from("api_keys")
        .update({ last_used_at: new Date(now).toISOString() })
        .eq("id", key.id)
        .then(
          ({ error }) => {
            if (error) console.error("[api] last_used_at update failed", error.code ?? "");
          },
          () => console.error("[api] last_used_at update failed"),
        );
    } catch {
      console.error("[api] last_used_at update failed");
    }
  }

  return {
    ...meta,
    kind: "api_key",
    userId: key.user_id,
    teamId: key.team_id,
    role,
    keyId: key.id,
    keyName: key.name ?? null,
    keyExpiresAt: key.expires_at ? new Date(key.expires_at).toISOString() : null,
    mode: toMode(key.mode),
    // null = all of this user's own accounts; [] = none. Never collapse the two.
    allowedAccountIds: Array.isArray(key.allowed_account_ids) ? [...key.allowed_account_ids] : null,
    plan: team.plan === "team" ? "team" : "creator",
  };
}
