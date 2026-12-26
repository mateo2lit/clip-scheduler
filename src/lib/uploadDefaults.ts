/** What the upload page fills in before anyone touches it. No imports with side effects, so it can be unit-tested. */
import { isOneAccountPerPost } from "@/lib/accountLimits";
import { isComingSoon } from "@/lib/platformAvailability";
import { CHOOSE_VISIBILITY_MESSAGE } from "@/lib/postingRules";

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
