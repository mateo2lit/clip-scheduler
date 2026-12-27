// API keys for the website's Settings → AI & API tab.
// The full key is returned once, at creation. Only its SHA-256 hex (key_hash) is stored, plus the
// first 12 characters ("cd_live_" + 4 random ones) for display. Nothing here logs a key or a hash.
import { randomBytes, createHash } from "node:crypto";
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { getUploadsBucket } from "@/lib/uploadsBucket";
import { apiError } from "@/lib/apiV1/errors";
import { isUuid, validationError } from "@/lib/apiV1/parse";
import { isApiEnabledForTeam, platformOffReason, publishModeFor, type PublishMode } from "@/lib/apiV1/rollout";
import {
  PLATFORMS,
  accountDisplayName,
  type CreateApiKeyInput,
  type Platform,
  type UpdateApiKeyInput,
} from "@/lib/apiV1/schemas";
import type { ActorMode, WebActor } from "@/lib/auth/actor";
import { recordAiConsent } from "./aiConsent";
import { API_KEY_LIMITS, enforce, rateLimit } from "./limits";
import { audit, auditEntryFor, type AuditAction } from "./audit";

export type ApiKeyView = {
  id: string;
  name: string;
  key_prefix: string;
  mode: ActorMode;
  allowed_account_ids: string[] | null;
  expires_at: string | null;
  last_used_at: string | null;
  revoked_at: string | null;
  created_at: string;
  user_id: string;
  is_mine: boolean;
};

type KeyRow = Omit<ApiKeyView, "is_mine"> & { team_id: string };

// Never key_hash.
const KEY_COLUMNS = "id, team_id, user_id, name, key_prefix, mode, allowed_account_ids, expires_at, last_used_at, revoked_at, created_at";
const KEY_PREFIX_LENGTH = 12;
const DAY_MS = 86_400_000;
/** Revoked keys shown in the list: the most recently revoked ones. */
const REVOKED_SHOWN = 20;

export function generateApiKey(): string {
  return `cd_live_${randomBytes(32).toString("base64url")}`; // 32 bytes → 43 base64url chars
}

export function hashApiKey(key: string): string {
  return createHash("sha256").update(key).digest("hex");
}

function dbFailure(what: string, error: { code?: string; message?: string }): Error {
  return new Error(`${what} failed: ${error.code ?? ""} ${error.message ?? ""}`.trim());
}

const isoOrNull = (v: string | null | undefined) => (v ? new Date(v).toISOString() : null);

function toView(row: KeyRow, web: WebActor): ApiKeyView {
  return {
    id: row.id,
    name: row.name,
    key_prefix: row.key_prefix,
    mode: row.mode,
    allowed_account_ids: row.allowed_account_ids ?? null,
    expires_at: isoOrNull(row.expires_at),
    last_used_at: isoOrNull(row.last_used_at),
    revoked_at: isoOrNull(row.revoked_at),
    created_at: new Date(row.created_at).toISOString(),
    user_id: row.user_id,
    is_mine: row.user_id === web.userId,
  };
}

const keyAudit = (web: WebActor, action: AuditAction, keyId: string, detail: string | null = null) =>
  audit(auditEntryFor(web, action, "ok", { type: "api_key", id: keyId }, detail));

const isOwnerOrAdmin = (web: WebActor) => web.role === "owner" || web.role === "admin";

async function keyLimit(teamId: string): Promise<number> {
  const { data, error } = await supabaseAdmin.from("teams").select("plan").eq("id", teamId).maybeSingle();
  if (error) throw dbFailure("team lookup", error);
  return data?.plan === "team" ? API_KEY_LIMITS.team : API_KEY_LIMITS.creator;
}

/** Keys of the team that are neither revoked nor expired. */
async function activeKeyCount(teamId: string): Promise<number> {
  const { data, error } = await supabaseAdmin.from("api_keys").select("id, expires_at").eq("team_id", teamId).is("revoked_at", null);
  if (error) throw dbFailure("key count", error);
  const now = Date.now();
  return (data ?? []).filter((k: { expires_at: string | null }) => k.expires_at === null || Date.parse(k.expires_at) > now).length;
}

/**
 * An allow-list may only name accounts this user connected in this team. null = every account;
 * an empty list is refused (a key that can reach nothing is almost certainly a mistake).
 */
async function checkAllowedAccounts(web: WebActor, ids: string[] | null | undefined): Promise<string[] | null> {
  if (ids == null) return null;
  if (ids.length === 0) {
    throw validationError("allowed_account_ids", "must not be empty; pass null to allow every account you connected, or list at least one account id", "too_small");
  }
  const unique = [...new Set(ids)];
  const malformed = unique.find((id) => !isUuid(id));
  if (malformed !== undefined) throw apiError("account_not_allowed", { account_id: malformed });
  const { data, error } = await supabaseAdmin
    .from("platform_accounts")
    .select("id")
    .eq("user_id", web.userId)
    .eq("team_id", web.teamId)
    .in("id", unique);
  if (error) throw dbFailure("account lookup", error);
  const owned = new Set((data ?? []).map((a: { id: string }) => a.id));
  const missing = unique.find((id) => !owned.has(id));
  if (missing !== undefined) throw apiError("account_not_allowed", { account_id: missing });
  return unique;
}

export async function listApiKeys(web: WebActor): Promise<{
  enabled: boolean;
  limit: number;
  active_count: number;
  keys: ApiKeyView[];
  accounts: Array<{ id: string; platform: Platform; display_name: string }>;
  publish_modes: Record<Platform, PublishMode>;
  /** Why each platform that is off is off. */
  off_reasons: Partial<Record<Platform, string>>;
}> {
  const publish_modes = Object.fromEntries(PLATFORMS.map((p) => [p, publishModeFor(p, web.teamId)])) as Record<Platform, PublishMode>;
  const off_reasons = Object.fromEntries(PLATFORMS.filter((p) => publish_modes[p] === "off").map((p) => [p, platformOffReason(p)]));
  if (!isApiEnabledForTeam(web.teamId)) {
    return { enabled: false, limit: 0, active_count: 0, keys: [], accounts: [], publish_modes, off_reasons };
  }

  const keysQuery = () => {
    const q = supabaseAdmin.from("api_keys").select(KEY_COLUMNS).eq("team_id", web.teamId);
    return isOwnerOrAdmin(web) ? q : q.eq("user_id", web.userId);
  };
  const [limit, active_count, live, revoked, accounts] = await Promise.all([
    keyLimit(web.teamId),
    activeKeyCount(web.teamId),
    keysQuery().is("revoked_at", null).order("created_at", { ascending: false }),
    keysQuery().not("revoked_at", "is", null).order("revoked_at", { ascending: false }).limit(REVOKED_SHOWN),
    supabaseAdmin.from("platform_accounts").select("id, provider, profile_name, label").eq("user_id", web.userId).eq("team_id", web.teamId),
  ]);
  if (live.error) throw dbFailure("key list", live.error);
  if (revoked.error) throw dbFailure("key list", revoked.error);
  if (accounts.error) throw dbFailure("account list", accounts.error);
  const keys = ([...(live.data ?? []), ...(revoked.data ?? [])] as KeyRow[]).sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at));

  return {
    enabled: true,
    limit,
    active_count,
    keys: keys.map((row) => toView(row, web)),
    accounts: (accounts.data ?? [])
      .filter((a: { provider: string }) => (PLATFORMS as readonly string[]).includes(a.provider))
      .map((a: { id: string; provider: Platform; profile_name: string | null; label: string | null }) => ({
        id: a.id,
        platform: a.provider,
        display_name: accountDisplayName(a),
      })),
    publish_modes,
    off_reasons,
  };
}

export async function createApiKey(web: WebActor, input: CreateApiKeyInput): Promise<{ key: string; api_key: ApiKeyView }> {
  if (!isApiEnabledForTeam(web.teamId)) throw apiError("api_access_disabled");

  const allowed = await checkAllowedAccounts(web, input.allowed_account_ids);
  const [limit, count] = await Promise.all([keyLimit(web.teamId), activeKeyCount(web.teamId)]);
  if (count >= limit) throw apiError("too_many_keys", { count });
  // At most 10 new keys an hour per person (refused, not queued, when the limiter is down).
  enforce(await rateLimit(`user:${web.userId}`, "key_create"), "key_create");

  const key = generateApiKey();
  const { data, error } = await supabaseAdmin
    .from("api_keys")
    .insert({
      team_id: web.teamId,
      user_id: web.userId,
      name: input.name,
      key_prefix: key.slice(0, KEY_PREFIX_LENGTH),
      key_hash: hashApiKey(key),
      mode: input.mode,
      allowed_account_ids: allowed,
      expires_at: input.expires_in_days ? new Date(Date.now() + input.expires_in_days * DAY_MS).toISOString() : null,
    })
    .select(KEY_COLUMNS)
    .single();
  if (error || !data) throw dbFailure("key insert", error ?? {});

  // Two creates at once can both pass the check above. Count again; if this one went over the
  // limit, delete it (it was never shown to anyone) and refuse. If both racers roll back, that fails safe.
  const after = await activeKeyCount(web.teamId);
  if (after > limit) {
    const removed = await supabaseAdmin.from("api_keys").delete().eq("id", data.id).eq("team_id", web.teamId);
    if (removed.error) throw dbFailure("key rollback", removed.error);
    throw apiError("too_many_keys", { count: after - 1 });
  }

  // No key without the record that its owner agreed to it (they ticked consent_version's text).
  try {
    await recordAiConsent(web, { type: "api_key", id: data.id });
  } catch (e) {
    await supabaseAdmin.from("api_keys").delete().eq("id", data.id).eq("team_id", web.teamId);
    throw e;
  }
  await keyAudit(web, "key_created", data.id, `mode ${input.mode}`);
  return { key, api_key: toView(data, web) };
}

/** Only the key's own creator can change it, only while it is not revoked, and only while the team has API access. */
export async function updateApiKey(web: WebActor, id: string, input: UpdateApiKeyInput): Promise<ApiKeyView> {
  if (!isApiEnabledForTeam(web.teamId)) throw apiError("api_access_disabled");
  if (!isUuid(id)) throw apiError("api_key_not_found");
  const found = await supabaseAdmin
    .from("api_keys")
    .select(KEY_COLUMNS)
    .eq("id", id)
    .eq("team_id", web.teamId)
    .eq("user_id", web.userId)
    .is("revoked_at", null)
    .maybeSingle();
  if (found.error) throw dbFailure("key lookup", found.error);
  if (!found.data) throw apiError("api_key_not_found");

  const patch: Record<string, unknown> = {};
  if (input.name !== undefined) patch.name = input.name;
  if (input.mode !== undefined) patch.mode = input.mode;
  if (input.allowed_account_ids !== undefined) patch.allowed_account_ids = await checkAllowedAccounts(web, input.allowed_account_ids);
  if (Object.keys(patch).length === 0) return toView(found.data, web);

  const { data, error } = await supabaseAdmin
    .from("api_keys")
    .update(patch)
    .eq("id", id)
    .eq("team_id", web.teamId)
    .eq("user_id", web.userId)
    .is("revoked_at", null)
    .select(KEY_COLUMNS)
    .maybeSingle();
  if (error) throw dbFailure("key update", error);
  if (!data) throw apiError("api_key_not_found");

  await keyAudit(web, "key_updated", id, Object.keys(patch).join(", "));
  return toView(data, web);
}

/**
 * A revoked key's pending upload tickets can never be completed: mark them expired (releasing their
 * storage reservations) and delete any file already uploaded for them, which would otherwise sit in
 * storage outside every limit and cleanup. Tickets already uploaded or completed are left alone.
 * Best effort: the revoke has happened, so failures are logged (short tags, no paths), never thrown.
 */
async function expireRevokedKeyTickets(teamId: string, keyId: string): Promise<void> {
  const expired = await supabaseAdmin
    .from("upload_tickets")
    .update({ status: "expired" })
    .eq("team_id", teamId)
    .eq("actor", `key:${keyId}`)
    .eq("status", "pending")
    .select("object_path");
  if (expired.error) {
    console.error("[api] expiring a revoked key's upload tickets failed", expired.error.code ?? "");
    return;
  }
  const paths = (expired.data ?? []).map((t: { object_path: string | null }) => t.object_path).filter((p): p is string => !!p);
  if (paths.length === 0) return;
  try {
    // A ticket with no file yet is simply absent from storage; remove() does not treat that as an error.
    const removed = await supabaseAdmin.storage.from(getUploadsBucket()).remove(paths);
    if (removed.error) console.error("[api] removing a revoked key's ticket files failed");
  } catch {
    console.error("[api] removing a revoked key's ticket files failed");
  }
}

/** The creator can revoke their key; owners and admins can revoke any key in the team. Repeating is harmless. */
export async function revokeApiKey(web: WebActor, id: string): Promise<{ id: string; revoked_at: string }> {
  if (!isUuid(id)) throw apiError("api_key_not_found");
  let revoke = supabaseAdmin
    .from("api_keys")
    .update({ revoked_at: new Date().toISOString() })
    .eq("id", id)
    .eq("team_id", web.teamId)
    .is("revoked_at", null);
  if (!isOwnerOrAdmin(web)) revoke = revoke.eq("user_id", web.userId);
  const { data, error } = await revoke.select("id, revoked_at").maybeSingle();
  if (error) throw dbFailure("key revoke", error);
  if (data) {
    await expireRevokedKeyTickets(web.teamId, id);
    await keyAudit(web, "key_revoked", id);
    return { id, revoked_at: new Date(data.revoked_at).toISOString() };
  }

  // Nothing changed: either the key is not this person's to revoke, or it was already revoked.
  let lookup = supabaseAdmin.from("api_keys").select("revoked_at").eq("id", id).eq("team_id", web.teamId);
  if (!isOwnerOrAdmin(web)) lookup = lookup.eq("user_id", web.userId);
  const found = await lookup.maybeSingle();
  if (found.error) throw dbFailure("key lookup", found.error);
  if (!found.data?.revoked_at) throw apiError("api_key_not_found");
  return { id, revoked_at: new Date(found.data.revoked_at).toISOString() };
}
