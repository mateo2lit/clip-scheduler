/**
 * Rules shared by the posting worker and the scheduled-posts routes: when a post may be sent
 * again, how long a platform may keep processing, which times are in the past, and which errors
 * mean "log in again".
 *
 * Import-free so it can be unit-tested standalone (scripts/test-posting-rules.mjs).
 */

const NAMES: Record<string, string> = {
  youtube: "YouTube", tiktok: "TikTok", instagram: "Instagram", facebook: "Facebook",
  linkedin: "LinkedIn", bluesky: "Bluesky", x: "X", pinterest: "Pinterest", snapchat: "Snapchat",
};

export function platformName(provider: string | null | undefined): string {
  const p = String(provider ?? "").toLowerCase();
  return NAMES[p] ?? (provider || "The platform");
}

// ── Times ────────────────────────────────────────────────────────────────────

/** A little lateness is normal: "post now" sends the browser's clock, and the page uploads a cover first. */
export const PAST_TIME_GRACE_MS = 5 * 60 * 1000;
export const PAST_TIME_MESSAGE = "That time has already passed. Pick a time in the future.";

/** True when `iso` is more than the grace period in the past. False for something that isn't a date. */
export function isPastTime(iso: string, nowMs: number = Date.now()): boolean {
  return Date.parse(iso) < nowMs - PAST_TIME_GRACE_MS;
}

// ── Accounts ─────────────────────────────────────────────────────────────────

/** A post whose account was disconnected. Avoids the words that send a "reconnect your account" email. */
export const ACCOUNT_REMOVED_MESSAGE =
  "The account for this post was disconnected. Schedule the post again.";

/** The account went away after the platform had already taken the video. */
export function accountRemovedWhileProcessing(provider: string): string {
  return `The account was disconnected before we could confirm this post. Check ${platformName(provider)} first.`;
}

/** Errors that only a new login can fix, whatever words the platform uses for them. */
export function isReconnectError(message: string | null | undefined): boolean {
  const m = String(message ?? "").toLowerCase();
  return (
    m.includes("not connected") ||
    m.includes("reconnect") ||
    m.includes("expired") ||
    m.includes("invalid_grant") ||
    m.includes("invalid_token") ||
    m.includes("invalid credentials") ||
    m.includes("token has been revoked") ||
    m.includes("tokenrevoked") ||
    // Meta's code for a login that no longer works.
    /"code":\s*190\b/.test(m) ||
    // X's answer to a used or revoked refresh token names no reason we could match on.
    /\bx token refresh failed: 400\b/.test(m)
  );
}

// ── Posts the platform is still working on ───────────────────────────────────

/** Platforms whose upload is accepted first and finished later; the worker checks on it each minute. */
const PROCESSING_LIMIT_MINUTES: Record<string, number> = {
  youtube: 120,
  // TikTok allows up to an hour just to fetch the video.
  tiktok: 120,
  instagram: 30,
  bluesky: 30,
};

export function canRecheck(provider: string | null | undefined): boolean {
  return Object.prototype.hasOwnProperty.call(PROCESSING_LIMIT_MINUTES, String(provider ?? "").toLowerCase());
}

/** True once a platform has had long enough. An unknown start time counts as long ago. */
export function processingTimedOut(provider: string, startedAt: string | null | undefined, nowMs: number = Date.now()): boolean {
  const started = startedAt ? Date.parse(startedAt) : NaN;
  if (Number.isNaN(started)) return true;
  return nowMs - started > (PROCESSING_LIMIT_MINUTES[provider] ?? 15) * 60_000;
}

export const stillProcessingMessage = (provider: string) =>
  `Still processing at ${platformName(provider)}. Retry checks again and won't post twice.`;

export const couldNotConfirmMessage = (provider: string) =>
  `Couldn't confirm this with ${platformName(provider)}. Retry checks again and won't post twice.`;

export const reconnectToConfirmMessage = (provider: string) =>
  `Reconnect ${platformName(provider)}, then Retry to check this post. It won't post twice.`;

/** Failures where the platform itself said this upload will never go out, so sending it again is right. */
const REJECTED = /^(YouTube processing failed|YouTube video not found|TikTok publish failed|Instagram media processing failed|Instagram dropped the video|Bluesky couldn't process)/;

/**
 * What Retry should do with a failed post. When the platform already holds the upload, check on
 * it ("recheck") instead of sending the video a second time.
 */
export function retryMode(post: {
  provider?: string | null;
  ig_container_id?: string | null;
  last_error?: string | null;
}): "recheck" | "resend" {
  if (!post.ig_container_id || !canRecheck(post.provider)) return "resend";
  return REJECTED.test(post.last_error ?? "") ? "resend" : "recheck";
}

/** Rows older than this are past the usual processing time and share a few checks per run. */
export const SLOW_PROCESSING_MS = 15 * 60 * 1000;

/** Slow rows are checked every fifth minute: each check costs a call from the platform's allowance. */
const SLOW_CHECK_EVERY_MINUTES = 5;

/**
 * Which processing rows one run checks: the first `freshMax` recent ones in the order given
 * (oldest first), plus, every fifth minute, `slowMax` slow ones in turns. Slow rows can't hold up
 * recent ones, and every slow row gets its turn.
 */
export function pickProcessingRows<T extends { ig_container_created_at?: string | null }>(
  rows: T[],
  nowMs: number,
  freshMax = 5,
  slowMax = 5
): T[] {
  const isSlow = (r: T) => !!r.ig_container_created_at && nowMs - Date.parse(r.ig_container_created_at) > SLOW_PROCESSING_MS;
  const fresh = rows.filter((r) => !isSlow(r)).slice(0, freshMax);
  const slow = rows.filter(isSlow);
  const minute = Math.floor(nowMs / 60_000);
  if (minute % SLOW_CHECK_EVERY_MINUTES !== 0) return fresh;
  if (slow.length <= slowMax) return [...fresh, ...slow];
  const start = ((minute / SLOW_CHECK_EVERY_MINUTES) * slowMax) % slow.length;
  return [...fresh, ...Array.from({ length: slowMax }, (_, i) => slow[(start + i) % slow.length])];
}

/** The request may have reached the platform but no usable answer came back. */
export function outcomeUnknown(message: string | null | undefined): boolean {
  const m = String(message ?? "").toLowerCase();
  return /fetch failed|network|socket|terminated|econnreset|etimedout|timed out|aborted/.test(m) || /post creation failed: 5\d\d\b/.test(m);
}

// ── Text ─────────────────────────────────────────────────────────────────────

/** Rows saved without a title carry this placeholder. It is a label for our pages, never text to publish. */
export function publishableTitle(title: string | null | undefined): string {
  const t = (title ?? "").trim();
  return t === "Untitled Clip" ? "" : t;
}

/** Title, blank line, description: the caption for platforms with a single text field. */
export function joinCaption(title: string | null | undefined, description: string | null | undefined): string {
  return [publishableTitle(title), (description ?? "").trim()].filter(Boolean).join("\n\n");
}

/** A text post's body with its hashtags, as the worker publishes it. */
export function textPostBody(content: { body?: unknown; hashtags?: unknown } | null | undefined): string {
  const body = typeof content?.body === "string" ? content.body : "";
  const tags = Array.isArray(content?.hashtags) ? content!.hashtags : [];
  return tags.length > 0 ? `${body}\n\n${tags.map((t) => `#${t}`).join(" ")}` : body;
}

// ── YouTube's daily upload limit ─────────────────────────────────────────────

/** Saved on a post that was moved because of the limit; also how a second time in a row is noticed. */
export const DAILY_LIMIT_MOVED_MESSAGE =
  "YouTube's daily upload limit was reached, so this post was moved to just after midnight Pacific time.";
export const DAILY_LIMIT_FAILED_MESSAGE =
  "YouTube quotaExceeded: the daily upload limit was reached again. Retry this post later.";

/** True for the limit on all of Clip Dash's uploads. A single channel's own limit is uploadLimitExceeded. */
export const isYouTubeDailyLimit = (message: string | null | undefined) => /quotaexceeded/i.test(message ?? "");

/** The next midnight in Los Angeles, when YouTube resets the limit. */
export function nextPacificMidnight(nowMs: number): number {
  const clock = (ms: number) => {
    const parts = new Intl.DateTimeFormat("en-US", {
      timeZone: "America/Los_Angeles", hourCycle: "h23", hour: "numeric", minute: "numeric", second: "numeric",
    }).formatToParts(new Date(ms));
    const n = (type: string) => Number(parts.find((p) => p.type === type)?.value ?? 0);
    return n("hour") * 3600 + n("minute") * 60 + n("second");
  };
  const DAY = 24 * 3600;
  let at = Math.floor(nowMs / 1000) * 1000 + (DAY - clock(nowMs)) * 1000;
  // On the two days a year the clocks change, this lands an hour early or late.
  const off = clock(at);
  if (off >= DAY / 2) at += (DAY - off) * 1000;
  else if (off > 0) at -= off * 1000;
  return at;
}

const YOUTUBE_TITLE_MAX = 100;
const YOUTUBE_DESCRIPTION_MAX_BYTES = 5000;

/** Why YouTube would refuse this text, or null. */
export function youtubeTextProblem(title: string | null | undefined, description: string | null | undefined): string | null {
  const t = title ?? "";
  const d = description ?? "";
  if (Array.from(t).length > YOUTUBE_TITLE_MAX) {
    return `YouTube titles can be up to ${YOUTUBE_TITLE_MAX} characters. This one is ${Array.from(t).length}.`;
  }
  if (/[<>]/.test(t) || /[<>]/.test(d)) return "YouTube doesn't allow < or > in titles or descriptions.";
  if (new TextEncoder().encode(d).length > YOUTUBE_DESCRIPTION_MAX_BYTES) {
    return "This description is too long for YouTube (5,000 characters at most).";
  }
  return null;
}

/** Text already scheduled that breaks YouTube's rules, made acceptable: better than missing the slot. */
export function cleanYouTubeText(title: string, description: string): { title: string; description: string } {
  const safe = (s: string) => s.replace(/</g, "\u2039").replace(/>/g, "\u203a");
  let d = safe(description);
  if (new TextEncoder().encode(d).length > YOUTUBE_DESCRIPTION_MAX_BYTES) {
    const bytes = new TextEncoder().encode(d).slice(0, YOUTUBE_DESCRIPTION_MAX_BYTES - 3);
    d = `${new TextDecoder().decode(bytes).replace(/\ufffd+$/, "").trimEnd()}\u2026`;
  }
  const t = Array.from(safe(title));
  return { title: t.length > YOUTUBE_TITLE_MAX ? `${t.slice(0, YOUTUBE_TITLE_MAX - 1).join("").trimEnd()}\u2026` : t.join(""), description: d };
}
