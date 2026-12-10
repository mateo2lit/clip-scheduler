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
    requirePlatformOn(actor, account);
    return account;
  });
}

/** platform_disabled when the account's platform is off for the actor's team. */
export function requirePlatformOn(actor: Actor, account: { id: string; provider: Platform }): void {
  if (publishModeFor(account.provider, actor.teamId) === "off") {
    throw apiError("platform_disabled", { platform: PLATFORM_LABELS[account.provider], account_id: account.id });
  }
}

/** The nightly refresh only renews tokens this close to expiry, so only then can its failure flag be current. */
const REFRESH_WINDOW_MS = 7 * 86_400_000;

/**
 * True when (a) a Meta/LinkedIn/Pinterest token's expiry has passed, or (b) the owner was told to
 * reconnect (last_reconnect_email_at is set) and the expiry is missing, unparseable or under 7 days
 * away. last_reconnect_email_at means "we told the owner to reconnect": the nightly refresh sets it
 * when a token can't be renewed, and the posting worker when a post fails with a reconnect-type
 * error. It is cleared by a successful nightly refresh and by every OAuth reconnect (the save of
 * the account row), so a reconnect always ends (b); a new token also ends (a). A flag next to an
 * expiry 7+ days ahead is ignored. By platform:
 * - Instagram, Facebook, LinkedIn, Pinterest: long-lived tokens; both (a) and (b).
 * - X: 2-hour access tokens renewed every night, so the expiry alone means nothing; (b) only.
 * - Bluesky: the nightly refresh clears its expiry to null; (b) only, i.e. the flag counts until a refresh succeeds or a reconnect.
 * - YouTube, TikTok: refreshed when posting and never by the nightly job; (b) only, set by a failed
 *   post and lasting until the account is reconnected.
 */
export function needsReconnect(row: AccountRow, nowMs: number): boolean {
  const expiresMs = row.expiry ? Date.parse(row.expiry) : NaN;
  const hasExpiry = !Number.isNaN(expiresMs);
  if (EXPIRING_TOKEN_PROVIDERS.includes(row.provider) && hasExpiry && expiresMs <= nowMs) return true;
  return !!row.last_reconnect_email_at && (!hasExpiry || expiresMs - nowMs < REFRESH_WINDOW_MS);
}

/** Platform, then display name, then id (plain code-unit order, so it never depends on locale). */
const byPlatformNameId = (a: ApiAccount, b: ApiAccount) =>
  a.platform !== b.platform
    ? (a.platform < b.platform ? -1 : 1)
    : a.display_name !== b.display_name
      ? (a.display_name < b.display_name ? -1 : 1)
      : (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

/**
 * The actor's accounts, minus platforms that are off for this team, sorted by platform, display
 * name, id. "auto" only when both the platform and the key are auto.
 */
export async function listAccounts(actor: Actor): Promise<ApiAccount[]> {
  const now = new Date();
  const visible = (await loadActorAccounts(actor))
    .map((account) => ({ account, mode: publishModeFor(account.provider, actor.teamId) }))
    .filter(({ mode }) => mode !== "off");
  const accounts: ApiAccount[] = await Promise.all(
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
  return accounts.sort(byPlatformNameId);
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
