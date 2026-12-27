/** What the upload page fills in before anyone touches it. No imports with side effects, so it can be unit-tested. */
import { isOneAccountPerPost } from "@/lib/accountLimits";
import { isComingSoon } from "@/lib/platformAvailability";
import { CHOOSE_VISIBILITY_MESSAGE, platformName } from "@/lib/postingRules";

export type PastPost = {
  id: string;
  group_id: string | null;
  provider: string | null;
  platform_account_id: string | null;
  privacy_status: string | null;
};

type Db = { from(table: string): any };

/** This person's latest posts that weren't drafts, newest first. Null when that couldn't be read. */
export async function readPastPosts(db: Db, userId: string): Promise<PastPost[] | null> {
  try {
    const { data, error } = await db
      .from("scheduled_posts")
      .select("id, group_id, provider, platform_account_id, privacy_status")
      .eq("user_id", userId)
      .neq("status", "draft")
      // Prepared by an AI app and not agreed to yet, so nobody chose what it says.
      .neq("status", "pending_approval")
      .order("created_at", { ascending: false })
      .limit(50);
    return error || !Array.isArray(data) ? null : data;
  } catch {
    return null;
  }
}

/** True only when it is certain: an unreadable history counts as someone who posted before. */
export function isFirstPost(past: PastPost[] | null): boolean {
  return past !== null && past.length === 0;
}

export type Selection = { platforms: string[]; accountIds: Record<string, string[]> };

type Account = { id: string; profileName: string | null; avatarUrl: string | null };
export type UploadAccounts = Record<string, Account[]>;
type AccountRow = { provider: string; id: string; label?: string | null; profile_name?: string; avatar_url?: string; needs_reconnect?: boolean };

/** An unreadable list isn't evidence that someone needs to connect. */
export function uploadAccounts(rows: AccountRow[] | null): UploadAccounts | null {
  if (!Array.isArray(rows)) return null;
  const lists: UploadAccounts = {};
  for (const row of rows) {
    if (!row.provider || !row.id || row.needs_reconnect) continue;
    (lists[row.provider] ??= []).push({ id: row.id, profileName: row.label || row.profile_name || null, avatarUrl: row.avatar_url || null });
  }
  return lists;
}

/** Keep explicit choices when returning from Settings. Facebook can bring in unwanted Pages. */
export function accountChoices(lists: UploadAccounts, previous: Selection["accountIds"] = {}): Selection["accountIds"] {
  const ids = { ...previous };
  for (const [platform, accounts] of Object.entries(lists)) {
    if (ids[platform] !== undefined) continue;
    ids[platform] = accounts.length > 1 && (platform === "facebook" || isOneAccountPerPost(platform))
      ? []
      : accounts.map((a) => a.id);
  }
  return ids;
}

/** A draft may name an account that has since been removed. Never substitute another one. */
export function postAccounts(lists: UploadAccounts | null, platforms: string[], ids: Selection["accountIds"]) {
  const preview: Record<string, Account> = {};
  const disconnected: string[] = [];
  const unpicked: string[] = [];
  if (lists) {
    for (const platform of platforms) {
      const accounts = lists[platform] ?? [];
      const picked = ids[platform] ?? [];
      const first = accounts.find((a) => a.id === picked[0]);
      if (accounts.length === 0) disconnected.push(platform);
      else if (picked.length === 0 || picked.some((id) => !accounts.some((a) => a.id === id))) unpicked.push(platform);
      if (first) preview[platform] = first;
    }
  }
  return { preview, disconnected, unpicked };
}

export function uploadTitle(filename: string): string {
  return filename.replace(/\.[^/.]+$/, "").replace(/[-_]/g, " ");
}

export function videoLength(duration: number | null): string | null {
  if (!duration || !Number.isFinite(duration) || duration <= 0) return null;
  const seconds = Math.max(1, Math.round(duration));
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor(seconds / 60) % 60;
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${hours ? `${hours}:${pad(minutes)}` : minutes}:${pad(seconds % 60)}`;
}

export function postError(platform: string, account: string | null, message: string): string {
  const name = platformName(platform);
  const prefix = `${name}: `;
  const detail = message.startsWith(prefix) ? message.slice(prefix.length) : message;
  if (detail.includes(name)) return account ? `${account}: ${detail}` : detail;
  return account ? `${name} (${account}): ${detail}` : prefix + detail;
}

/**
 * The accounts to start with: the only one connected, or else the ones the last post went to, as far
 * as they are still connected. Null leaves the choice open.
 */
export function startSelection(connected: Record<string, Array<{ id: string }>>, past: PastPost[] | null): Selection | null {
  const all = Object.entries(connected).flatMap(([provider, accounts]) =>
    isComingSoon(provider) ? [] : accounts.map((a) => ({ provider, id: a.id }))
  );
  if (all.length === 1) return { platforms: [all[0].provider], accountIds: { [all[0].provider]: [all[0].id] } };

  const last = past?.[0];
  if (!last) return null;
  const group = past!.filter((p) => (last.group_id ? p.group_id === last.group_id : p.id === last.id));
  const accountIds: Record<string, string[]> = {};
  for (const { provider, id } of all) {
    if (!group.some((p) => p.provider === provider && p.platform_account_id === id)) continue;
    if (accountIds[provider] && isOneAccountPerPost(provider)) continue;
    (accountIds[provider] ??= []).push(id);
  }
  const platforms = Object.keys(accountIds);
  return platforms.length > 0 ? { platforms, accountIds } : null;
}

// ── Who can see a YouTube video ──────────────────────────────────────────────

export type YouTubeVisibility = "public" | "unlisted" | "private";

/** Where the last choice is kept, per person (see accountStorageKey). */
export const YT_VISIBILITY_KEY = "clipdash_yt_visibility";

export function isYouTubeVisibility(value: unknown): value is YouTubeVisibility {
  return value === "public" || value === "unlisted" || value === "private";
}

/**
 * The visibility to start with, "" when it was never chosen. Posts used to start as Private, so a
 * past Public or Unlisted post was a choice, and a Private one says nothing. A default saved in
 * Settings goes before this.
 */
export function startVisibility(remembered: string | null, past: PastPost[] | null): YouTubeVisibility | "" {
  if (isYouTubeVisibility(remembered)) return remembered;
  const last = past?.find((p) => p.provider === "youtube")?.privacy_status;
  return last === "public" || last === "unlisted" ? last : "";
}

/** Why a video can't go to YouTube yet, or null. */
export function visibilityProblem(opts: { isVideo: boolean; platforms: string[]; visibility: string }): string | null {
  return opts.isVideo && opts.platforms.includes("youtube") && !isYouTubeVisibility(opts.visibility) ? CHOOSE_VISIBILITY_MESSAGE : null;
}

type PostAction =
  | { kind: "settings"; tab: "connected" | "subscription"; label: string }
  | { kind: "billing" | "wait"; label: string }
  | { kind: "focus"; target: string; label: string };

/** The next step in the editor. Publishing still has to pass every check. */
export function nextPostAction(opts: {
  planBlocked: boolean;
  checkingPlan: boolean;
  planPastDue: boolean;
  canStartTrial: boolean;
  teamLoading: boolean;
  role: string | null;
  disconnected: string[];
  noAccounts: boolean;
  unpicked: string[];
  selectedPlatforms: string[];
  ytVisibilityProblem: string | null;
  tikTokAction?: { target: string; label: string };
}): PostAction | null {
  if (opts.planBlocked) {
    if (opts.checkingPlan || opts.teamLoading) return { kind: "wait", label: "Checking plan..." };
    if (opts.role && opts.role !== "owner") return { kind: "focus", target: "plan-help", label: "View plan details" };
    if (opts.planPastDue) return { kind: "billing", label: "Update card" };
    return { kind: "settings", tab: "subscription", label: opts.canStartTrial ? "Start free trial" : "See plans" };
  }
  const missing = opts.disconnected[0];
  if (missing || opts.noAccounts) {
    if (opts.teamLoading) return { kind: "wait", label: "Checking accounts..." };
    if (opts.role === "member") return { kind: "focus", target: "connect-help", label: "View connection details" };
    return { kind: "settings", tab: "connected", label: missing ? `Connect ${platformName(missing)}` : "Connect account" };
  }
  if (!opts.selectedPlatforms.length) return { kind: "focus", target: "publish-to", label: "Choose where to post" };
  if (opts.unpicked.length) return { kind: "focus", target: `accounts-${opts.unpicked[0]}`, label: "Choose an account" };
  if (opts.ytVisibilityProblem) return { kind: "focus", target: "yt-visibility", label: "Choose who can see it" };
  if (opts.tikTokAction) return { kind: "focus", ...opts.tikTokAction };
  return null;
}
