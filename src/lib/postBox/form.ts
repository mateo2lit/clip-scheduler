// The box in the chat without its screen: what it starts with, what is still missing, and the request
// it sends. The checks are the API's own functions, run here first so a problem shows while the person
// types; the server runs them again. Pure: scripts/test-post-box-form.mjs drives it.
import { ONE_ACCOUNT_PER_POST } from "@/lib/accountLimits";
import { isApiError, type Issue } from "@/lib/apiV1/errors";
import { checkTargetSettings } from "@/lib/apiV1/platformSettings";
import { captionTooLongError, rowText, storedSettings, youtubeBracketErrors } from "@/lib/apiV1/postText";
import { MAX_AHEAD_DAYS } from "@/lib/apiV1/schedule";
import { CreatePostBody, PLATFORMS, PLATFORM_LABELS, type CreatePostInput, type Platform } from "@/lib/apiV1/schemas";
import { CAPTION_LIMITS, composedText, lengthIn } from "@/lib/services/postPreview";
import { AI_LABEL_PLATFORMS } from "@/lib/postOptions";
import type { PostDraft } from "./draft";
import { PLATFORM_OPTIONS, type OptionField } from "./options";
import { instantOf, wallTime } from "./zone";

export type BoxAccount = { id: string; platform: Platform; display_name: string; needs_reconnect: boolean };
export type OffPlatform = { platform: Platform; reason: string };
export type VideoFacts = { duration_seconds: number | null; width: number | null; height: number | null } | null;

export type BoxForm = {
  uploadId: string | null;
  accountIds: string[];
  caption: string;
  title: string;
  /** A platform's own text; a platform that is not in here uses the shared one. */
  ownText: Partial<Record<Platform, { title: string; caption: string }>>;
  when: "now" | "at";
  /** The person's wall clock, "2026-12-28T17:00". Kept while `when` is "now". */
  local: string;
  aiGenerated: boolean;
  settings: Partial<Record<Platform, Record<string, unknown>>>;
  /** Pinterest board by account. */
  boards: Record<string, string>;
  allowDuplicate: boolean;
};

export type BoxProblem = { platform: Platform | null; accountId?: string; field: string; message: string };

const HOUR = 3_600_000;
export const supportsAiLabel = (platform: Platform): boolean => (AI_LABEL_PLATFORMS as readonly string[]).includes(platform);
/** Platforms that take a title of their own; the others put it before the caption. */
export const hasOwnTitle = (platform: Platform): boolean => ["youtube", "facebook", "linkedin", "pinterest"].includes(platform);

/** YouTube shows a vertical or square video up to 3 minutes as a Short: the composer's rule for its default. */
export function fitsShort(video: VideoFacts): boolean {
  if (!video || video.width === null || video.height === null) return true;
  return video.width <= video.height && (video.duration_seconds === null || video.duration_seconds <= 180);
}

/**
 * The form the box opens with, and what the person has to know about it: a platform they named with
 * several accounts (they pick one; the box never guesses), without an account, or that is off.
 */
export function initialForm(draft: PostDraft, accounts: readonly BoxAccount[], off: readonly OffPlatform[], timeZone: string, nowMs: number): { form: BoxForm; notes: string[] } {
  const notes: string[] = [];
  const chosen = accounts.filter((a) => draft.account_ids.includes(a.id));
  if (chosen.length < draft.account_ids.length) notes.push("An account your assistant named isn't available here. Pick the accounts below.");
  for (const platform of draft.platforms) {
    if (chosen.some((a) => a.platform === platform)) continue;
    const mine = accounts.filter((a) => a.platform === platform);
    if (mine.length === 1) chosen.push(mine[0]);
    else if (mine.length > 1) notes.push(`You have ${mine.length} ${PLATFORM_LABELS[platform]} accounts. Pick where this goes.`);
    else if (!off.some((o) => o.platform === platform)) notes.push(`No ${PLATFORM_LABELS[platform]} account is connected. You can connect one on Clip Dash.`);
  }
  const accountIds = chosen.reduce<string[]>((ids, a) => withAccount(ids, a, accounts), []);
  if (chosen.length > accountIds.length) notes.push(ONE_ACCOUNT_PER_POST.x);

  const at = draft.time?.type === "at" ? wallTime(Date.parse(draft.time.at), timeZone) : draft.time?.type === "local" ? draft.time.local : null;
  return {
    form: {
      uploadId: draft.upload_id,
      accountIds,
      caption: draft.caption,
      title: draft.title,
      ownText: Object.fromEntries(Object.entries(draft.platform_captions).map(([p, caption]) => [p, { title: "", caption }])),
      when: draft.time?.type === "now" ? "now" : at ? "at" : "now",
      local: at ?? wallTime(Math.ceil((nowMs + HOUR) / HOUR) * HOUR, timeZone),
      aiGenerated: draft.ai_generated,
      settings: JSON.parse(JSON.stringify(draft.settings)),
      boards: {},
      allowDuplicate: false,
    },
    notes,
  };
}

/** Adds an account; on X, where one post goes to one account, it takes the other one's place. */
export function withAccount(ids: readonly string[], account: BoxAccount, accounts: readonly BoxAccount[]): string[] {
  if (ids.includes(account.id)) return [...ids];
  const kept = account.platform in ONE_ACCOUNT_PER_POST ? ids.filter((id) => accounts.find((a) => a.id === id)?.platform !== account.platform) : ids;
  return [...kept, account.id];
}

export const chosenAccounts = (form: BoxForm, accounts: readonly BoxAccount[]): BoxAccount[] => accounts.filter((a) => form.accountIds.includes(a.id));
export const chosenPlatforms = (form: BoxForm, accounts: readonly BoxAccount[]): Platform[] =>
  PLATFORMS.filter((p) => chosenAccounts(form, accounts).some((a) => a.platform === p));

// ---- Settings ----

const isStory = (platform: Platform, settings: Record<string, unknown>) => platform === "instagram" && settings.ig_type === "story";
export const fieldApplies = (platform: Platform, field: OptionField, settings: Record<string, unknown>): boolean => !(field.notForStory && isStory(platform, settings));

/** What is sent for a platform: the fields that apply, without blanks, plus YouTube's Short default. */
export function settingsFor(form: BoxForm, platform: Platform, video: VideoFacts): Record<string, unknown> {
  const raw = form.settings[platform] ?? {};
  const out: Record<string, unknown> = {};
  for (const field of PLATFORM_OPTIONS[platform]) {
    const value = raw[field.key];
    if (value === undefined || value === null || !fieldApplies(platform, field, raw)) continue;
    if (typeof value === "string" && value.trim() === "") continue;
    out[field.key] = typeof value === "string" ? value.trim() : value;
  }
  if (platform === "youtube" && out.is_short === undefined) out.is_short = fitsShort(video);
  return out;
}

/** How many options behind "More options" are not at their default, so nothing is changed out of sight. */
export function changedCount(form: BoxForm, platform: Platform): number {
  const raw = form.settings[platform] ?? {};
  return PLATFORM_OPTIONS[platform].filter((f) => f.more && fieldApplies(platform, f, raw) && raw[f.key] !== undefined && raw[f.key] !== "").length;
}

/** The person's change to one option. A value back at the default is not kept, so nothing extra is sent. */
export function withSetting(form: BoxForm, platform: Platform, field: OptionField, value: unknown): BoxForm {
  const next = { ...(form.settings[platform] ?? {}) };
  const atDefault = value === undefined || value === "" || (field.kind === "toggle" && value === field.fallback);
  if (atDefault) delete next[field.key];
  else next[field.key] = value;
  return { ...form, settings: { ...form.settings, [platform]: next } };
}

// ---- Text ----

export const textFor = (form: BoxForm, platform: Platform): { title: string; caption: string } => {
  const own = form.ownText[platform];
  // Without a title of its own, a platform that shows one uses the shared title, as on the website.
  return own ? { title: own.title.trim() ? own.title : form.title, caption: own.caption } : { title: form.title, caption: form.caption };
};

const plainMessage = (e: unknown): string => {
  if (!isApiError(e)) return "This text can't be used.";
  const issue = (e.details?.issues as Issue[] | undefined)?.[0];
  return forPeople(issue?.message ?? e.message);
};
const capitalize = (s: string) => (s ? s[0].toUpperCase() + s.slice(1) : s);
/** The API's advice about "targets" and other calls means nothing in the box. */
const forPeople = (message: string): string => capitalize(message.replace(/ Shorten it, or give this target its own shorter (title|caption)\.$/, " Shorten it, or write a shorter one for this platform only."));

type Count = { length: number; max: number; label: string };
/** How long the text is by the platform's own count, against the limit it is closest to. Null when it has no text (a Story). */
export function textCount(form: BoxForm, platform: Platform, field: "title" | "caption"): Count | null {
  const settings = form.settings[platform] ?? {};
  if (isStory(platform, settings)) return null;
  const { title, caption } = textFor(form, platform);
  let composed;
  try {
    const row = rowText(platform, title, caption, null);
    composed = composedText({ provider: platform, title: row.title, description: row.description, settings });
  } catch {
    composed = { title, caption };
  }
  const value = composed[field];
  if (value === null) return null;
  const counts = CAPTION_LIMITS[platform].filter((l) => l.field === field).map((l) => ({ length: lengthIn(value, l.unit), max: l.max, label: l.unit === "utf8_bytes" ? "bytes" : "characters" }));
  return counts.sort((a, b) => b.length / b.max - a.length / a.max)[0] ?? null;
}

function textProblems(form: BoxForm, platform: Platform): BoxProblem[] {
  const { title, caption } = textFor(form, platform);
  let row;
  try {
    row = rowText(platform, title, caption, null);
  } catch (e) {
    return [{ platform, field: platform === "youtube" ? "title" : "caption", message: platform === "youtube" ? "YouTube needs a title" : plainMessage(e) }];
  }
  if (platform === "youtube") {
    const brackets = youtubeBracketErrors(row, null);
    if (brackets.length > 0) return brackets.map((e) => ({ platform, field: String((e.details?.issues as Issue[])[0].path), message: plainMessage(e) }));
  }
  const settings = storedSettings(platform, form.settings[platform] ?? {}, form.aiGenerated);
  const tooLong = captionTooLongError(platform, "", composedText({ provider: platform, title: row.title, description: row.description, settings }), settings);
  return tooLong ? [{ platform, field: String(tooLong.details?.field ?? "caption"), message: plainMessage(tooLong) }] : [];
}

function settingProblems(form: BoxForm, platform: Platform, video: VideoFacts): BoxProblem[] {
  const out: BoxProblem[] = [];
  const settings = settingsFor(form, platform, video);
  const label = (key: string) => PLATFORM_OPTIONS[platform].find((f) => f.key === key)?.label ?? key;
  // Nothing is chosen for the person here, not even what an assistant suggested.
  if (platform === "youtube" && settings.privacy_status === undefined) out.push({ platform, field: "privacy_status", message: "Choose who can watch this YouTube video" });
  if (platform === "youtube" && settings.made_for_kids === undefined) out.push({ platform, field: "made_for_kids", message: "Say whether this video is made for kids" });
  for (const field of PLATFORM_OPTIONS[platform]) {
    if (field.kind !== "seconds" || typeof settings[field.key] !== "number" || !video?.duration_seconds) continue;
    if ((settings[field.key] as number) > video.duration_seconds * 1000) out.push({ platform, field: field.key, message: `${field.label}: that time is after the end of the video` });
  }
  const check = checkTargetSettings(platform, settings);
  if (!check.ok && check.code === "validation_failed") {
    for (const issue of check.issues) {
      const key = issue.path.split(".")[0];
      out.push({ platform, field: key, message: key === "link" ? "Destination link: enter a full link starting with https://" : `${label(key)}: ${issue.message}` });
    }
  }
  return out;
}

// ---- Everything together ----

export function scheduledInstant(form: BoxForm, timeZone: string): number | null {
  return form.when === "now" ? null : instantOf(form.local, timeZone);
}

export type BoxContext = { accounts: readonly BoxAccount[]; video: VideoFacts; videoProblem: string | null; timeZone: string; boardsInBox: boolean };

/** Every reason the box can't be submitted yet, in the order the box shows its parts. */
export function boxProblems(form: BoxForm, ctx: BoxContext, nowMs: number): BoxProblem[] {
  const out: BoxProblem[] = [];
  const general = (field: string, message: string) => out.push({ platform: null, field, message });
  if (!form.uploadId) general("video", "Choose a video");
  else if (ctx.videoProblem) general("video", ctx.videoProblem);
  const chosen = chosenAccounts(form, ctx.accounts);
  if (chosen.length === 0) general("accounts", "Choose where to post");
  if (form.when === "at") {
    const at = scheduledInstant(form, ctx.timeZone);
    if (at === null) general("time", "Choose a date and time");
    else if (at < nowMs - 60_000) general("time", "That time has already passed. Pick a time in the future.");
    else if (at > nowMs + MAX_AHEAD_DAYS * 24 * HOUR) general("time", "Pick a time within a year from now.");
  }
  for (const platform of chosenPlatforms(form, ctx.accounts)) {
    out.push(...textProblems(form, platform), ...settingProblems(form, platform, ctx.video));
    if (platform === "pinterest" && ctx.boardsInBox) {
      for (const a of chosen.filter((x) => x.platform === "pinterest" && !form.boards[x.id])) out.push({ platform, accountId: a.id, field: "board_id", message: "Choose a Pinterest board" });
    }
  }
  return out;
}

/** The request for box_submit. Only meaningful when boxProblems is empty; throws when the form can't make one. */
export function buildPost(form: BoxForm, ctx: BoxContext): CreatePostInput {
  const at = scheduledInstant(form, ctx.timeZone);
  return CreatePostBody.parse({
    upload_id: form.uploadId,
    caption: form.caption,
    ...(form.title.trim() ? { title: form.title } : {}),
    ...(form.aiGenerated ? { ai_generated: true } : {}),
    targets: chosenAccounts(form, ctx.accounts).map((a) => {
      const own = form.ownText[a.platform];
      const settings = { ...settingsFor(form, a.platform, ctx.video), ...(a.platform === "pinterest" && form.boards[a.id] ? { board_id: form.boards[a.id] } : {}) };
      return {
        account_id: a.id,
        ...(own ? { caption: own.caption, ...(own.title.trim() ? { title: own.title } : {}) } : {}),
        ...(Object.keys(settings).length > 0 ? { settings } : {}),
      };
    }),
    schedule: at === null ? { type: "now" } : { type: "at", at: new Date(at).toISOString() },
    ...(form.allowDuplicate ? { allow_duplicate: true } : {}),
  });
}

/** Options the approval page still asks for, so the person knows before they go there. */
export function leftForApproval(platform: Platform, ctx: Pick<BoxContext, "boardsInBox">): string | null {
  if (platform === "tiktok") return "You'll finish TikTok on Clip Dash. TikTok wants its privacy and content questions answered there.";
  if (platform === "pinterest" && !ctx.boardsInBox) return "You'll pick the board on Clip Dash. Pinterest doesn't let board names be shared with AI apps.";
  return null;
}

// ---- What the server refused ----

const SERVER_WORDS: Readonly<Record<string, string>> = {
  duplicate_post: "This video already has a post on this account.",
  x_duplicate_across_accounts: "This video already has a post on another X account, and X takes the same video on one account only. Leave X out.",
  account_not_allowed: "This account isn't available here any more. Leave it out.",
  upload_not_found: "This video is no longer there. Choose another one.",
  upload_deleted: "This video is no longer there. Choose another one.",
  upload_not_ready: "This video is still being processed. Try again in a minute.",
  rate_limited: "You've made as many posts as this connection allows for today. Try again tomorrow, or post from the Clip Dash website.",
};

/** The server's problems with a submitted request, in the box's words and next to the account they belong to. */
export function serverProblems(issues: readonly Issue[], sent: CreatePostInput, accounts: readonly BoxAccount[]): BoxProblem[] {
  const seen = new Set<string>();
  return issues.flatMap((issue) => {
    const m = /^targets\.(\d+)(?:\.(.+))?$/.exec(issue.path ?? "");
    const account = m ? accounts.find((a) => a.id === sent.targets[Number(m[1])]?.account_id) : undefined;
    const platform = account?.platform ?? null;
    let message = SERVER_WORDS[issue.code] ?? forPeople(issue.message);
    if (issue.code === "platform_disabled") message = issue.message.replace(/ Pick an account on another platform.*$/, " Leave it out, or post it from the Clip Dash website.");
    if (issue.code === "cap_reached" && platform && !/Pacific time/.test(issue.message)) message = `This account already has as many posts as it can take within 24 hours of that time. Choose another time.`;
    if (issue.path === "schedule.at") message = "That time doesn't work. Pick a time in the future, within a year.";
    const field = (m?.[2] ?? issue.path ?? "").replace(/^settings\./, "") || "other";
    const key = `${account?.id ?? ""}|${message}`;
    if (seen.has(key)) return [];
    seen.add(key);
    return [{ platform, ...(account ? { accountId: account.id } : {}), field, message }];
  });
}

export const isDuplicate = (issues: readonly Issue[]): boolean => issues.some((i) => i.code === "duplicate_post");
