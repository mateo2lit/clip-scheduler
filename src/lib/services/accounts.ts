// The platform accounts an API actor can see and post to: accounts its own user connected in its
// own team, narrowed by the key's allow-list. Tokens, avatars and page ids are never selected.
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { apiError } from "@/lib/apiV1/errors";
import { publishModeFor } from "@/lib/apiV1/rollout";
import { PLATFORMS, PLATFORM_LABELS, accountDisplayName, type Platform } from "@/lib/apiV1/schemas";
import type { ApiAccount, Workspace } from "@/lib/apiV1/responses";
import type { Actor } from "@/lib/auth/actor";
import {
  MAX_UPLOAD_BYTES,
  PENDING_APPROVAL_DAYS,
  RATE_LIMITS,
  UPLOAD_TICKET_TTL_SECONDS,
  postsRemainingToday,
  storageUsage,
} from "./limits";

export type AccountRow = {
  id: string;
  provider: Platform;
  user_id: string;
  team_id: string;
  profile_name: string | null;
  label: string | null;
  expiry: string | null;
  last_reconnect_email_at: string | null;
};

const ACCOUNT_COLUMNS = "id, provider, user_id, team_id, profile_name, label, expiry, last_reconnect_email_at";

/** Providers whose stored token stops working at `expiry` until the user reconnects. */
const EXPIRING_TOKEN_PROVIDERS: readonly string[] = ["instagram", "facebook", "linkedin", "pinterest"];

const isPlatform = (p: string): p is Platform => (PLATFORMS as readonly string[]).includes(p);

/** Own accounts in the actor's team, narrowed by the allow-list (null = all, [] = none); every platform, even off ones. */
export async function loadActorAccounts(actor: Actor): Promise<AccountRow[]> {
  const allowed = actor.allowedAccountIds;
  if (allowed && allowed.length === 0) return [];
  const { data, error } = await supabaseAdmin
    .from("platform_accounts")
    .select(ACCOUNT_COLUMNS)
    .eq("user_id", actor.userId)
    .eq("team_id", actor.teamId);
  if (error) throw new Error(`account lookup failed: ${error.code ?? ""} ${error.message ?? ""}`.trim());
  return ((data ?? []) as AccountRow[]).filter((a) => isPlatform(a.provider) && (allowed === null || allowed.includes(a.id)));
}

/**
 * The rows for `ids`, in the same order. account_not_allowed for any id outside the actor's set;
 * platform_disabled for an account whose platform is off for this team.
 */
export async function requireActorAccounts(actor: Actor, ids: string[]): Promise<AccountRow[]> {
  const byId = new Map((await loadActorAccounts(actor)).map((a) => [a.id, a]));
  return ids.map((id) => {
    const account = byId.get(id);
    if (!account) throw apiError("account_not_allowed", { account_id: id });
    if (publishModeFor(account.provider, actor.teamId) === "off") {
      throw apiError("platform_disabled", { platform: PLATFORM_LABELS[account.provider], account_id: id });
    }
    return account;
  });
}

/** The nightly refresh failed (a reconnect email went out), or a Meta/LinkedIn/Pinterest token has expired. */
export function needsReconnect(row: AccountRow, nowMs: number): boolean {
  if (row.last_reconnect_email_at) return true;
  if (!EXPIRING_TOKEN_PROVIDERS.includes(row.provider) || !row.expiry) return false;
  const expiresMs = Date.parse(row.expiry);
  return !Number.isNaN(expiresMs) && expiresMs <= nowMs;
}

/** The actor's accounts, minus platforms that are off for this team. "auto" only when both the platform and the key are auto. */
export async function listAccounts(actor: Actor): Promise<ApiAccount[]> {
  const now = new Date();
  const visible = (await loadActorAccounts(actor))
    .map((account) => ({ account, mode: publishModeFor(account.provider, actor.teamId) }))
    .filter(({ mode }) => mode !== "off");
  return Promise.all(
    visible.map(async ({ account, mode }) => ({
      id: account.id,
      platform: account.provider,
      display_name: accountDisplayName(account),
      label: account.label ?? null,
      needs_reconnect: needsReconnect(account, now.getTime()),
      publish_mode: mode === "auto" && actor.mode === "auto" ? ("auto" as const) : ("approval" as const),
      posts_remaining_today: await postsRemainingToday(account, now),
    })),
  );
}

/** The workspace, its storage and this key's settings and limits. No plan or billing fields. */
export async function getWorkspace(actor: Actor): Promise<Workspace> {
  const [team, storage] = await Promise.all([
    supabaseAdmin.from("teams").select("id, name").eq("id", actor.teamId).maybeSingle<{ id: string; name: string | null }>(),
    storageUsage(actor.teamId, actor.plan),
  ]);
  if (team.error) throw new Error(`team lookup failed: ${team.error.code ?? ""} ${team.error.message ?? ""}`.trim());
  return {
    team: { id: actor.teamId, name: team.data?.name ?? "" },
    storage,
    key: {
      id: actor.keyId ?? "",
      name: actor.keyName ?? "",
      mode: actor.mode,
      allowed_account_ids: actor.allowedAccountIds,
      expires_at: actor.keyExpiresAt,
    },
    limits: {
      requests_per_minute: RATE_LIMITS.all.max,
      writes_per_minute: RATE_LIMITS.write.max,
      upload_tickets_per_hour: RATE_LIMITS.upload_tickets.max,
      posts_per_day: RATE_LIMITS.posts.max,
      max_upload_bytes: MAX_UPLOAD_BYTES,
      upload_ticket_ttl_seconds: UPLOAD_TICKET_TTL_SECONDS,
      pending_approval_days: PENDING_APPROVAL_DAYS,
    },
  };
}
