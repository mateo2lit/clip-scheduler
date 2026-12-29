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
export const CHOOSE_VISIBILITY_MESSAGE = "Choose who can see your YouTube video.";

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
  // These only hold the video until Clip Dash makes the post, so there is nothing to look for.
  if (["x", "pinterest", "bluesky"].includes(provider)) {
    return "The account was disconnected before this could be posted. Schedule the post again.";
  }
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
  // Both only hold the video: the post itself is made once they are done with it.
  x: 60,
  pinterest: 60,
};

/** While YouTube's daily allowance is used up nothing can be asked until it resets, so wait for that. */
const YOUTUBE_LIMIT_WAIT_MINUTES = 26 * 60;

export function canRecheck(provider: string | null | undefined): boolean {
  return Object.prototype.hasOwnProperty.call(PROCESSING_LIMIT_MINUTES, String(provider ?? "").toLowerCase());
}

/**
 * True once a platform has had long enough. An unknown start time counts as long ago. `checkError`
 * is the error the latest check ended with, if it did.
 */
export function processingTimedOut(
  provider: string,
  startedAt: string | null | undefined,
  nowMs: number = Date.now(),
  checkError?: string
): boolean {
  const started = startedAt ? Date.parse(startedAt) : NaN;
  if (Number.isNaN(started)) return true;
  const limit = provider === "youtube" && /quotaexceeded|exceeded your\b.*\bquota/i.test(checkError ?? "")
    ? YOUTUBE_LIMIT_WAIT_MINUTES
    : PROCESSING_LIMIT_MINUTES[provider] ?? 15;
  return nowMs - started > limit * 60_000;
}

export const YOUTUBE_UNCONFIRMED = "YouTube hasn’t confirmed this upload yet. We’ll keep checking.";

export const youtubeConfirmationCutoff = (nowMs: number) =>
  new Date(nowMs - PROCESSING_LIMIT_MINUTES.youtube * 60_000).toISOString();

export const stillProcessingMessage = (provider: string) =>
  `Still processing at ${platformName(provider)}. Retry checks again and won't post twice.`;

export const couldNotConfirmMessage = (provider: string) =>
  `Couldn't confirm this with ${platformName(provider)}. Retry checks again and won't post twice.`;

export const reconnectToConfirmMessage = (provider: string) =>
  `Reconnect ${platformName(provider)}, then Retry to check this post. It won't post twice.`;

/** Shown when the platform may have published a post but Clip Dash can't tell. */
export const MAYBE_POSTED_MESSAGE =
  "This post may have been published, but Clip Dash couldn't save that. Check the platform before retrying, or it may post twice.";
/** A run died while it was sending the post. */
export const UPLOAD_STOPPED_MESSAGE =
  "The upload stopped before it finished (it may have taken too long). Check the platform, then retry.";

/** True for a failed post that may be live all the same (the last one: accountRemovedWhileProcessing). */
export const mayBeLive = (lastError: string | null | undefined) =>
  /^(This post may have been published|The upload stopped before it finished|The account was disconnected before we could confirm this post)/.test(lastError ?? "");

/** Failures where the platform itself said this upload will never go out, so sending it again is right. */
const REJECTED = /^(YouTube processing failed|YouTube video not found|TikTok publish failed|Instagram media processing failed|Instagram dropped the video|Bluesky couldn't process|X couldn't process|X dropped the video|Pinterest couldn't process|Pinterest dropped the video)/;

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

/**
 * True for the platforms that can say whether an upload they hold went out, so checking on it can't
 * post a second time. With the others (X, Pinterest, Bluesky) the check makes the post.
 */
export const checkCantPostTwice = (provider: string | null | undefined) =>
  ["youtube", "tiktok", "instagram"].includes(String(provider ?? ""));

/**
 * True when Retry could publish a post that is already live, so its owner has to say yes first.
 * Asking YouTube, TikTok or Instagram about an upload they hold can't do that: they answer whether
 * it went out. X, Pinterest and Bluesky can't, so there Retry makes the post again.
 */
export function retryNeedsConfirm(post: Parameters<typeof retryMode>[0]): boolean {
  if (!mayBeLive(post.last_error)) return false;
  return retryMode(post) === "resend" || !checkCantPostTwice(post.provider);
}

/** Rows older than this are past the usual processing time and share a few checks per run. */
export const SLOW_PROCESSING_MS = 15 * 60 * 1000;

/** Slow rows are checked every fifth minute: each check costs a call from the platform's allowance. */
const SLOW_CHECK_EVERY_MINUTES = 5;

export function slowCheckTurn(nowMs: number): number | null {
  const minute = Math.floor(nowMs / 60_000);
  return minute % SLOW_CHECK_EVERY_MINUTES === 0 ? minute / SLOW_CHECK_EVERY_MINUTES : null;
}

/**
 * Which processing rows one run checks: the first `freshMax` recent ones in the order given
 * (oldest first), and every fifth minute, before those, `slowMax` slow ones in turns. Slow rows
 * can't hold up recent ones for more than one run in five, and because they come first then, a busy
 * queue can't use up the time for them either: each gets its turn, and its end at the time limit.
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
  const turn = slowCheckTurn(nowMs);
  if (turn === null) return fresh;
  if (slow.length <= slowMax) return [...slow, ...fresh];
  const start = (turn * slowMax) % slow.length;
  return [...Array.from({ length: slowMax }, (_, i) => slow[(start + i) % slow.length]), ...fresh];
}

/** The request may have reached the platform but no usable answer came back. */
export function outcomeUnknown(message: string | null | undefined): boolean {
  const m = String(message ?? "").toLowerCase();
  return /fetch failed|network|socket|terminated|econnreset|etimedout|epipe|premature close|other side closed|timed out|aborted/.test(m) ||
    // An outage, by number or in Google's words.
    /\bfailed: 5\d\d\b|backend error|internal error|service is currently unavailable/.test(m) ||
    // Accepted, but the answer couldn't be read or had no id in it.
    /did not return|no (?:video|post) id was returned|no post id returned|unexpected (?:token|end)/.test(m);
}

// ── Trying again by itself ───────────────────────────────────────────────────

/** Our own X allowance is used up. X says so with a 429, but waiting a minute doesn't help. */
export const isXUsageCap = (message: string | null | undefined) => /usage[\s_-]?cap/i.test(message ?? "");

/** How many times a post is put back for the next run after a passing error. */
export const BRIEF_RETRIES = 3;

/**
 * A lost connection, an outage or a rate limit: likely gone a minute later. Only a reason to try
 * again while the platform can't have published anything yet; see outcomeUnknown for after that.
 */
export function isBriefError(message: string | null | undefined): boolean {
  if (isReconnectError(message) || isXUsageCap(message)) return false;
  const m = String(message ?? "").toLowerCase();
  return (
    /fetch failed|socket hang up|network error|terminated|econnreset|econnrefused|etimedout|eai_again|no answer within/.test(m) ||
    /\b(?:failed|error|storage|url\. status)[:=\s]{1,2}(?:429|50[0234])\b/.test(m)
  );
}

/** Saved on a post that is waiting to be tried again; also how the tries are counted. */
export const briefRetryMessage = (attempt: number) =>
  `A brief connection problem stopped this post. Trying again (${attempt} of ${BRIEF_RETRIES}).`;

/** How many times this post has already been put back. */
export function briefRetriesSoFar(lastError: string | null | undefined): number {
  return Number(/^A brief connection problem stopped this post\. Trying again \((\d+) of/.exec(lastError ?? "")?.[1] ?? 0);
}

// ── Plans ────────────────────────────────────────────────────────────────────

export const PLAN_ENDED_MESSAGE =
  "Your plan ended, so this post wasn't published. Resubscribe in Settings, then retry it or schedule it again.";

/**
 * True when a team's plan no longer covers publishing. New posts need a trial or an active plan;
 * posts already scheduled also go out while a failed payment can still be fixed (past_due). With
 * no status saved there is nothing to say that a plan ended.
 */
export function planEnded(planStatus: string | null | undefined): boolean {
  return !!planStatus && !["trialing", "active", "past_due"].includes(planStatus);
}

// ── Sharing out one run ──────────────────────────────────────────────────────

/** Due posts with every account's oldest first, then every account's second, and so on. */
export function fairOrder<T extends { id?: string; platform_account_id?: string | null }>(posts: T[]): T[] {
  const seen = new Map<string, number>();
  return posts
    .map((post, index) => {
      const key = post.platform_account_id ?? post.id ?? String(index);
      const turn = seen.get(key) ?? 0;
      seen.set(key, turn + 1);
      return { post, index, turn };
    })
    .sort((a, b) => a.turn - b.turn || a.index - b.index)
    .map(({ post }) => post);
}

/**
 * Runs `work` on the items, at most `limit` at a time and never two that share a key, starting them
 * in order where that allows. `mayStart` is asked before each start; once it says no and nothing is
 * running, the rest are returned untouched. An item whose work throws never stops the others.
 * With the same `busy` set, two calls running at once don't share a key either; an item that has to
 * wait for the other call is returned.
 */
export async function runLimited<T>(
  items: T[],
  options: { limit: number; keysOf: (item: T) => string[]; mayStart: () => boolean; busy?: Set<string> },
  work: (item: T) => Promise<void>
): Promise<T[]> {
  const waiting = [...items];
  const busy = options.busy ?? new Set<string>();
  const running = new Set<Promise<void>>();
  for (;;) {
    const next = running.size < options.limit ? waiting.findIndex((item) => !options.keysOf(item).some((k) => busy.has(k))) : -1;
    if (next >= 0 && options.mayStart()) {
      const [item] = waiting.splice(next, 1);
      const keys = options.keysOf(item);
      keys.forEach((k) => busy.add(k));
      const job: Promise<void> = work(item).catch(() => {}).finally(() => {
        keys.forEach((k) => busy.delete(k));
        running.delete(job);
      });
      running.add(job);
      continue;
    }
    if (running.size === 0) return waiting;
    await Promise.race(running);
  }
}

// ── Files ────────────────────────────────────────────────────────────────────

/**
 * Removes the file of a video nobody needs any more, in the order src/lib/uploadDeletion.ts uses:
 * the upload is marked first, because from then on no new post can use it; then `stillUnneeded` is
 * asked once more for a post made in between; only then the file goes. When it stays, the mark is
 * taken back. Returns whether the file was removed. Never throws.
 */
export async function removeUploadFile(
  db: { from(table: string): any; storage: { from(bucket: string): any } },
  upload: { id: string; bucket: string; path: string },
  stillUnneeded: () => Promise<boolean>
): Promise<boolean> {
  try {
    const { data: marked, error } = await db.from("uploads").update({ storage_deleted: true })
      .eq("id", upload.id).eq("storage_deleted", false).select("id");
    // No row changed: somebody else is deleting it, or already has.
    if (error || (Array.isArray(marked) && marked.length === 0)) return false;
  } catch {
    return false;
  }
  try {
    if (await stillUnneeded()) {
      const { error } = await db.storage.from(upload.bucket).remove([upload.path]);
      if (!error) return true;
      console.error(`[file-cleanup] storage refused to delete the file of upload ${upload.id}:`, error.message);
    }
  } catch (e: any) {
    console.error(`[file-cleanup] upload ${upload.id}:`, e?.message);
  }
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const { error } = await db.from("uploads").update({ storage_deleted: false }).eq("id", upload.id);
      if (!error) return false;
    } catch {
      // Tried once more, then logged
    }
  }
  console.error(`[file-cleanup] upload ${upload.id} is marked deleted, but its file is still there`);
  return false;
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

/**
 * YouTube's quota day that `ms` falls in: from midnight in Los Angeles (`start`) up to the next one
 * (`end`, not included). 23 or 25 hours long when the clocks change. `date` is that day, YYYY-MM-DD.
 */
export function pacificDay(ms: number): { start: number; end: number; date: string } {
  const end = nextPacificMidnight(ms);
  // 26 hours before a midnight is always late on the day before.
  const start = nextPacificMidnight(end - 26 * 3_600_000);
  const date = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Los_Angeles", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(start));
  return { start, end, date };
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
