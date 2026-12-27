// The platform accounts an API actor can see and post to: accounts its own user connected in its
// own team, narrowed by the key's allow-list. Tokens, avatars and page ids are never selected.
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { apiError } from "@/lib/apiV1/errors";
import { apiAccountNames, type ApiAccountName } from "@/lib/apiV1/accountNames";
import { platformOffReason, publishModeFor } from "@/lib/apiV1/rollout";
import { PLATFORMS, PLATFORM_LABELS, type Platform } from "@/lib/apiV1/schemas";
import type { AccountList, ApiAccount, Workspace } from "@/lib/apiV1/responses";
import type { Actor } from "@/lib/auth/actor";
import {
  MAX_UPLOAD_BYTES,
  PENDING_APPROVAL_DAYS,
  RATE_LIMITS,
  UPLOAD_TICKET_TTL_SECONDS,
  postsRemainingToday,
  storageUsage,
} from "./limits";
import { isMissingColumn } from "./postRows";

export type AccountRow = {
  id: string;
  provider: Platform;
  user_id: string;
  team_id: string;
  profile_name: string | null;
  label: string | null;
  expiry: string | null;
  last_reconnect_email_at: string | null;
  created_at?: string | null;
};

const ACCOUNT_COLUMNS = "id, provider, user_id, team_id, profile_name, label, expiry, last_reconnect_email_at";

/** Providers whose stored token stops working at `expiry` until the user reconnects. */
const EXPIRING_TOKEN_PROVIDERS: readonly string[] = ["instagram", "facebook", "linkedin", "pinterest"];

const isPlatform = (p: string): p is Platform => (PLATFORMS as readonly string[]).includes(p);

/** Every account the actor's user connected in the actor's team, whatever the key's allow-list says. */
async function loadOwnAccounts(actor: Actor): Promise<AccountRow[]> {
  const read = (columns: string) => supabaseAdmin.from("platform_accounts").select(columns).eq("user_id", actor.userId).eq("team_id", actor.teamId);
  // created_at only puts the accounts in order (apiAccountNames). No migration in this repo creates
  // it, so a database without it still answers.
  let { data, error } = await read(`${ACCOUNT_COLUMNS}, created_at`);
  if (isMissingColumn(error)) ({ data, error } = await read(ACCOUNT_COLUMNS));
  if (error) throw new Error(`account lookup failed: ${error.code ?? ""} ${error.message ?? ""}`.trim());
  return ((data ?? []) as unknown as AccountRow[]).filter((a) => isPlatform(a.provider));
}

const allowedOnly = (actor: Actor, rows: AccountRow[]) =>
  actor.allowedAccountIds === null ? rows : rows.filter((a) => actor.allowedAccountIds!.includes(a.id));

/** Own accounts in the actor's team, narrowed by the allow-list (null = all, [] = none); every platform, even off ones. */
export async function loadActorAccounts(actor: Actor): Promise<AccountRow[]> {
  if (actor.allowedAccountIds?.length === 0) return [];
  return allowedOnly(actor, await loadOwnAccounts(actor));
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

/** platform_disabled for the account, with why its platform is off. */
export const platformDisabled = (account: { id: string; provider: Platform }) =>
  apiError("platform_disabled", { platform: PLATFORM_LABELS[account.provider], account_id: account.id, reason: platformOffReason(account.provider) });

/** platform_disabled when the account's platform is off for the actor's team. */
export function requirePlatformOn(actor: Actor, account: { id: string; provider: Platform }): void {
  if (publishModeFor(account.provider, actor.teamId) === "off") {
    throw platformDisabled(account);
  }
}

/** The nightly refresh only renews tokens this close to expiry, so only then can its failure flag be current. */
const REFRESH_WINDOW_MS = 7 * 86_400_000;

/**
 * True when (a) a Meta/LinkedIn/Pinterest token's expiry has passed, or (b) the nightly refresh
 * failed (last_reconnect_email_at is set) and the expiry is missing, unparseable or under 7 days away.
 * The flag is cleared only by a later successful nightly refresh, never by an OAuth reconnect, so a
 * flag next to an expiry 7+ days ahead belongs to a token that has since been replaced and is ignored.
 * By platform:
 * - Instagram, Facebook, LinkedIn, Pinterest: long-lived tokens; both (a) and (b).
 * - X: 2-hour access tokens renewed every night, so the expiry alone means nothing; (b) only.
 * - Bluesky: the nightly refresh clears its expiry to null; (b) only, i.e. the flag counts until a refresh succeeds.
 * - YouTube, TikTok: refreshed when posting; the nightly job never flags them; never true.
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
 * name, id; and each platform the actor has an account on that is off, with the reason. "auto" only
 * when both the platform and the key are auto. Names: apiAccountNames.
 */
export async function accountList(actor: Actor): Promise<AccountList> {
  if (actor.allowedAccountIds?.length === 0) return { accounts: [], unavailable_platforms: [] };
  const now = new Date();
  const own = await loadOwnAccounts(actor);
  const names = apiAccountNames(own);
  const reachable = allowedOnly(actor, own).map((account) => ({ account, mode: publishModeFor(account.provider, actor.teamId) }));
  const accounts: ApiAccount[] = await Promise.all(
    reachable
      .filter(({ mode }) => mode !== "off")
      .map(async ({ account, mode }) => ({
        id: account.id,
        platform: account.provider,
        ...(names.get(account.id) as ApiAccountName),
        needs_reconnect: needsReconnect(account, now.getTime()),
        publish_mode: mode === "auto" && actor.mode === "auto" ? ("auto" as const) : ("approval" as const),
        posts_remaining_today: await postsRemainingToday(account, now),
      })),
  );
  const off = new Set(reachable.filter(({ mode }) => mode === "off").map(({ account }) => account.provider));
  return {
    accounts: accounts.sort(byPlatformNameId),
    unavailable_platforms: PLATFORMS.filter((p) => off.has(p)).map((platform) => ({ platform, reason: platformOffReason(platform) })),
  };
}

/** accountList's accounts alone. */
export const listAccounts = async (actor: Actor): Promise<ApiAccount[]> => (await accountList(actor)).accounts;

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
      id: actor.keyId ?? actor.connectionId ?? "",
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
