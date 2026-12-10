// Posts made through the API. One create call = one group: a server-generated group_id and one
// scheduled_posts row per target, written in a single insert. Status is decided for the whole
// group: every row is `scheduled` only if every target is auto-eligible (isAutoEligible);
// otherwise every row is `pending_approval` and waits for the person who connected the accounts.
// Identity (user, team, key) comes only from the actor. Views never carry tokens, storage paths
// or signed URLs.
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { ONE_ACCOUNT_PER_POST } from "@/lib/accountLimits";
import { getPostUrl } from "@/lib/postLinks";
import { humanizePostError } from "@/lib/postErrorMessages";
import { PLATFORM_SETTINGS_COLUMNS } from "@/lib/scheduledPostSettings";
import { decodeCursor, keysetPage } from "@/lib/apiV1/cursor";
import { ApiError, apiError, isApiError, type Issue } from "@/lib/apiV1/errors";
import { validationError } from "@/lib/apiV1/parse";
import { checkTargetSettings } from "@/lib/apiV1/platformSettings";
import { publishModeFor } from "@/lib/apiV1/rollout";
import { resolveScheduleTime } from "@/lib/apiV1/schedule";
import { PLATFORM_LABELS, type CreatePostInput, type ListPostsInput, type Platform } from "@/lib/apiV1/schemas";
import { GROUP_STATUSES, type Page, type PostGroupView, type PostValidation, type PostView } from "@/lib/apiV1/responses";
import { approvalUrl } from "@/lib/apiV1/urls";
import { actorKey, requireMode, type Actor } from "@/lib/auth/actor";
import { loadActorAccounts, requireActorAccounts, type AccountRow } from "./accounts";
import { notifyApprovalNeeded } from "./approvals";
import { audit, auditEntryFor } from "./audit";
import { withIdempotency } from "./idempotency";
import { RATE_LIMITS, checkAccountCap, checkProjectYouTubeGuard, enforce, postsRemainingToday, rateLimit, rateRemaining } from "./limits";
import { captionProblem, publishedText, type PublishedText } from "./postPreview";
import { loadTicket, loadUpload, uploadView, type UploadRow } from "./uploadTickets";

// ---- Rows and views (shared with reading, editing and approval) ----

/** Every column a post view needs. Never tokens, never storage paths. */
export const POST_COLUMNS =
  "id, group_id, team_id, user_id, upload_id, provider, platform_account_id, status, title, description, privacy_status, scheduled_for, posted_at, last_error, platform_post_id, needs_choices, source, pending_since, created_at, youtube_settings, tiktok_settings, instagram_settings, facebook_settings, linkedin_settings, bluesky_settings, x_settings, pinterest_settings";

type Settings = Record<string, unknown>;

export type PostRow = {
  id: string;
  group_id: string | null;
  team_id: string | null;
  user_id: string | null;
  upload_id: string | null;
  provider: string;
  platform_account_id: string | null;
  status: string;
  title: string | null;
  description: string | null;
  privacy_status: string | null;
  scheduled_for: string | null;
  posted_at: string | null;
  last_error: string | null;
  platform_post_id: string | null;
  needs_choices: string[] | null;
  source: string | null;
  pending_since: string | null;
  created_at: string;
  youtube_settings?: Settings | null;
  tiktok_settings?: Settings | null;
  instagram_settings?: Settings | null;
  facebook_settings?: Settings | null;
  linkedin_settings?: Settings | null;
  bluesky_settings?: Settings | null;
  x_settings?: Settings | null;
  pinterest_settings?: Settings | null;
};

export type GroupStatus = (typeof GROUP_STATUSES)[number];

const isObject = (v: unknown): v is Settings => typeof v === "object" && v !== null && !Array.isArray(v);
/** A stored timestamp as UTC ISO for display only (never for filters or comparisons). */
const toIso = (t: string | null | undefined): string | null => (t && !Number.isNaN(Date.parse(t)) ? new Date(t).toISOString() : (t ?? null));

/** The row's own platform settings (`<provider>_settings`), or null. */
function rowSettings(row: PostRow): Settings | null {
  const column = PLATFORM_SETTINGS_COLUMNS[row.provider];
  const value = column ? (row as unknown as Record<string, unknown>)[column] : null;
  return isObject(value) ? value : null;
}

/**
 * The title and caption as a caller sends them: the reverse of rowText. A LinkedIn row whose
 * caption is stored in `title` (empty description) reads back as that caption with no title.
 */
function callerText(row: PostRow): { title: string | null; caption: string } {
  if (row.provider === "linkedin" && !row.description && row.title) return { title: null, caption: row.title };
  return { title: row.title ?? null, caption: row.description ?? "" };
}

/** A stored row as the API shows it. `warnings` are only known when the post is created. */
export function toPostView(row: PostRow, warnings: string[] = []): PostView {
  const provider = row.provider as Platform;
  const supplied = callerText(row);
  return {
    id: row.id,
    group_id: row.group_id ?? null,
    platform: provider,
    account_id: row.platform_account_id ?? null,
    status: (row.status === "ig_processing" ? "processing" : row.status) as PostView["status"],
    title: supplied.title,
    caption: supplied.caption,
    published_text: publishedText({ provider, title: row.title ?? null, description: row.description ?? null, settings: rowSettings(row) }),
    scheduled_for: toIso(row.scheduled_for),
    posted_at: toIso(row.posted_at),
    error: row.status === "failed" ? humanizePostError(row.provider, row.last_error) : null,
    platform_post_id: row.platform_post_id ?? null,
    post_url: getPostUrl(row.provider, row.platform_post_id ?? null, { youtubeIsShort: row.youtube_settings?.is_short === true }),
    approval_url: row.status === "pending_approval" && row.group_id ? approvalUrl(row.group_id) : null,
    needs_choices: Array.isArray(row.needs_choices) ? [...row.needs_choices] : [],
    source: row.source === "api" || row.source === "mcp" ? row.source : "web",
    read_only: row.status === "draft",
    created_at: toIso(row.created_at) ?? "",
    warnings: [...warnings],
  };
}

/** One status for a group of posts. */
export function groupStatus(statuses: string[]): GroupStatus {
  if (statuses.some((s) => s === "pending_approval")) return "pending_approval";
  if (statuses.every((s) => s === "draft")) return "draft";
  if (statuses.every((s) => s === "posted")) return "posted";
  if (statuses.every((s) => s === "failed")) return "failed";
  if (statuses.every((s) => s === "posted" || s === "failed")) return "partially_failed";
  if (statuses.every((s) => s === "scheduled")) return "scheduled";
  return "in_progress";
}

/** A group as the API shows it; `warnings` by post id (create only). */
export function toGroupView(groupId: string, rows: PostRow[], warnings: Record<string, string[]> = {}): PostGroupView {
  const status = groupStatus(rows.map((r) => r.status));
  const pending = status === "pending_approval";
  return {
    group_id: groupId,
    status,
    approval_required: pending,
    approval_url: pending ? approvalUrl(groupId) : null,
    posts: rows.map((r) => toPostView(r, warnings[r.id] ?? [])),
  };
}

// ---- Approval ----

/**
 * True when a post on `account` may skip approval: the platform's publish mode for the team is
 * `auto`, the key's mode is `auto`, the account is in the key's set, and nothing is left for a
 * person to choose. TikTok never qualifies. The same test is used at creation and at edit time.
 */
export function isAutoEligible(actor: Actor, account: { id: string; provider: Platform }, needsChoices: string[]): boolean {
  if (account.provider === "tiktok" || needsChoices.length > 0) return false;
  if (actor.mode !== "auto") return false;
  if (actor.allowedAccountIds !== null && !actor.allowedAccountIds.includes(account.id)) return false;
  return publishModeFor(account.provider, actor.teamId) === "auto";
}

/** What a person must still choose on the approval page (scheduled_posts.needs_choices). */
function needsChoicesFor(provider: Platform, settings: Settings): string[] {
  if (provider === "tiktok") return ["tiktok"];
  if (provider === "youtube") {
    return [settings.privacy_status === undefined && "privacy_status", settings.made_for_kids === undefined && "made_for_kids"].filter(
      (x): x is string => !!x,
    );
  }
  if (provider === "pinterest" && settings.board_id === undefined) return ["board_id"];
  return [];
}

// ---- Field mapping ----

/** The settings key each platform's AI label is stored under (as src/lib/postOptions.ts reads it). */
const AI_LABEL_KEYS: Partial<Record<Platform, string>> = {
  tiktok: "aigc_disclosure",
  youtube: "contains_synthetic_media",
  instagram: "ai_generated",
  x: "made_with_ai",
  pinterest: "ai_generated",
};
/** Platforms whose worker puts the title in front of the caption, so the default title is empty. */
const EMPTY_DEFAULT_TITLE: readonly Platform[] = ["tiktok", "instagram", "bluesky", "x"];
const DEFAULT_TITLE = "Untitled Clip";

/** The validated settings as stored: YouTube's privacy goes to its column, Instagram's type defaults to Reel, AI label added. Null when empty. */
function storedSettings(provider: Platform, settings: Settings, aiGenerated: boolean): Settings | null {
  const out: Settings = { ...settings };
  if (provider === "youtube") delete out.privacy_status;
  if (provider === "instagram" && out.ig_type === undefined) out.ig_type = "reel";
  const aiKey = AI_LABEL_KEYS[provider];
  if (aiGenerated && aiKey) out[aiKey] = true;
  return Object.keys(out).length > 0 ? out : null;
}

/**
 * The row's title and description columns. YouTube needs a title. LinkedIn publishes
 * title + caption, and the worker fills an empty title with its own text, so a LinkedIn target
 * without a title stores its caption as the title and an empty description.
 */
function rowText(provider: Platform, title: string | undefined, caption: string, at: string): { title: string; description: string } {
  const hasTitle = title !== undefined && title.trim() !== "";
  if (provider === "youtube" && !hasTitle) {
    throw validationError(`${at}.title`, 'YouTube needs a title: send "title" for the whole post, or "title" on this target');
  }
  if (provider === "linkedin" && !hasTitle) {
    if (caption.trim() === "") throw validationError(`${at}.caption`, "LinkedIn needs some text: send a caption or a title for this target");
    return { title: caption, description: "" };
  }
  return { title: title ?? (EMPTY_DEFAULT_TITLE.includes(provider) ? "" : DEFAULT_TITLE), description: caption };
}

// ---- Checks ----

/** The upload, if it belongs to the team and its video can be posted. */
async function usableUpload(teamId: string, uploadId: string): Promise<UploadRow> {
  const upload = await loadUpload(teamId, uploadId);
  if (!upload) {
    const ticket = await loadTicket(teamId, uploadId);
    if (!ticket) throw apiError("upload_not_found", { upload_id: uploadId });
    const status = uploadView(ticket, null).status;
    // A completed ticket whose uploads row is gone: the video was cleaned up.
    if (status === "completed") throw apiError("upload_deleted", { upload_id: uploadId });
    // An expired or rejected ticket will never get a video: the caller needs a new upload.
    if (status === "expired" || status === "failed") throw apiError("upload_deleted", { upload_id: uploadId, status });
    throw apiError("upload_not_ready", { upload_id: uploadId, status });
  }
  if (upload.storage_deleted) throw apiError("upload_deleted", { upload_id: uploadId });
  if (upload.render_status === "rendering") throw apiError("upload_not_ready", { upload_id: uploadId, status: "rendering" });
  if (upload.render_status) throw apiError("upload_deleted", { upload_id: uploadId, status: "render_failed" });
  return upload;
}

/** duplicate_post when this (upload, account) pair already has a post in this team that did not fail. */
async function checkDuplicate(teamId: string, uploadId: string, account: AccountRow): Promise<void> {
  const { data, error } = await supabaseAdmin
    .from("scheduled_posts")
    .select("id, status")
    .eq("team_id", teamId)
    .eq("upload_id", uploadId)
    .eq("platform_account_id", account.id)
    .neq("status", "failed")
    .order("created_at", { ascending: true })
    .limit(1);
  if (error) throw new Error(`duplicate check failed: ${error.code ?? ""}`.trim());
  const existing = (data ?? [])[0] as { id: string; status: string } | undefined;
  if (existing) {
    throw apiError("duplicate_post", { account_id: account.id, existing_post_id: existing.id, existing_status: existing.status });
  }
}

/**
 * x_duplicate_across_accounts when the upload already has a post in this team that did not fail on
 * another (or a disconnected) X account. Team-scoped, like checkDuplicate: another team's posts are
 * never revealed (and an upload is only ever posted by its own team).
 */
async function checkXAcrossAccounts(teamId: string, uploadId: string, account: AccountRow): Promise<void> {
  const { data, error } = await supabaseAdmin
    .from("scheduled_posts")
    .select("id")
    .eq("team_id", teamId)
    .eq("upload_id", uploadId)
    .eq("provider", "x")
    .neq("status", "failed")
    .or(`platform_account_id.is.null,platform_account_id.neq.${account.id}`)
    .order("created_at", { ascending: true })
    .limit(1);
  if (error) throw new Error(`X duplicate check failed: ${error.code ?? ""}`.trim());
  const existing = (data ?? [])[0] as { id: string } | undefined;
  if (existing) throw apiError("x_duplicate_across_accounts", { account_id: account.id, existing_post_id: existing.id });
}

/** An ApiError as validation issues; validation_failed expands to its own issues. */
function issuesOf(e: ApiError, path: string): Issue[] {
  const listed = e.code === "validation_failed" ? e.details?.issues : undefined;
  if (Array.isArray(listed)) {
    return (listed as Issue[]).map((i) => ({ code: "validation_failed", message: i.message, path: i.path ?? path }));
  }
  return [{ code: e.code, message: e.message, path }];
}

/**
 * Runs one check. Throw mode (create): any error propagates. Collect mode (validate): an ApiError
 * becomes issues in `sink` and the result is null; other errors (database failures) still throw.
 */
async function check<T>(collect: boolean, sink: Issue[], path: string, fn: () => T | Promise<T>): Promise<T | null> {
  try {
    return await fn();
  } catch (e) {
    if (!collect || !isApiError(e)) throw e;
    sink.push(...issuesOf(e, path));
    return null;
  }
}

// ---- Planning (shared by validate and create) ----

type TargetPlan = {
  index: number;
  accountId: string;
  account: AccountRow | null;
  errors: Issue[];
  warnings: string[];
  needsChoices: string[];
  text: PublishedText | null;
  postsRemaining: number | null;
  /** The row to insert, minus group_id, status and pending_since; null when the target has errors. */
  values: Record<string, unknown> | null;
};

type PostPlan = { now: number; errors: Issue[]; targets: TargetPlan[]; autoEligible: boolean };

/**
 * Everything createPost would check, in this order: the upload; the time; the accounts; one X
 * account per group; per target (settings, title, caption length, duplicates, X across accounts,
 * the account's cap); the project YouTube guard. `collect: false` throws the first problem;
 * `collect: true` gathers them (top-level vs per target). Writes nothing.
 */
async function planPost(actor: Actor, input: CreatePostInput, collect: boolean, source: "api" | "mcp"): Promise<PostPlan> {
  const now = Date.now();
  const errors: Issue[] = [];

  const upload = await check(collect, errors, "upload_id", () => usableUpload(actor.teamId, input.upload_id));
  const scheduledFor = await check(collect, errors, "schedule.at", () => resolveScheduleTime(input.schedule, now));

  const targets: TargetPlan[] = input.targets.map((t, index) => ({
    index, accountId: t.account_id, account: null, errors: [], warnings: [], needsChoices: [], text: null, postsRemaining: null, values: null,
  }));

  if (collect) {
    await Promise.all(targets.map(async (tp) => {
      tp.account = await check(true, tp.errors, `targets.${tp.index}.account_id`, async () => (await requireActorAccounts(actor, [tp.accountId]))[0]);
    }));
  } else {
    (await requireActorAccounts(actor, targets.map((t) => t.accountId))).forEach((a, i) => { targets[i].account = a; });
  }

  if (targets.filter((t) => t.account?.provider === "x").length > 1) {
    await check(collect, errors, "targets", () => { throw validationError("targets", ONE_ACCOUNT_PER_POST.x); });
  }

  // Targets are checked side by side; in throw mode the lowest-numbered target's problem wins.
  // Without a usable upload of this team, nothing that looks posts up by upload_id may run (it would
  // reveal another team's posts on that id).
  const uploadOk = upload !== null;
  const settled = await Promise.allSettled(targets.map((tp) => planTarget(actor, input, tp, { collect, scheduledFor, source, uploadOk })));
  const failed = settled.find((s): s is PromiseRejectedResult => s.status === "rejected");
  if (failed) throw failed.reason;

  const youtubeRows = targets.filter((t) => t.account?.provider === "youtube").length;
  await check(collect, errors, "targets", () => checkProjectYouTubeGuard(youtubeRows, new Date(now)));

  const eligible = targets.map((t) => t.account !== null && isAutoEligible(actor, t.account, t.needsChoices));
  const autoEligible = eligible.every(Boolean);
  for (const tp of targets) tp.warnings.push(...targetWarnings(actor, tp, { autoEligible, selfEligible: eligible[tp.index], upload }));
  return { now, errors, targets, autoEligible };
}

async function planTarget(
  actor: Actor,
  input: CreatePostInput,
  tp: TargetPlan,
  ctx: { collect: boolean; scheduledFor: Date | null; source: "api" | "mcp"; uploadOk: boolean },
): Promise<void> {
  const account = tp.account;
  if (!account) return;
  const target = input.targets[tp.index];
  const provider = account.provider;
  const at = `targets.${tp.index}`;
  const step = <T>(path: string, fn: () => T | Promise<T>) => check(ctx.collect, tp.errors, path, fn);

  const settings = await step(`${at}.settings`, () => {
    const r = checkTargetSettings(provider, target.settings);
    if (r.ok) return r.value;
    if (r.code === "tiktok_choices_made_at_approval") throw apiError(r.code, { fields: r.fields.join(", ") });
    const issues = r.issues.map((i) => ({ code: "invalid_setting", message: i.message, path: i.path ? `${at}.settings.${i.path}` : `${at}.settings` }));
    throw new ApiError("validation_failed", { first_issue: `${issues[0].path}: ${issues[0].message}`, issues });
  });
  const text = await step(`${at}.title`, () => rowText(provider, target.title ?? input.title, target.caption ?? input.caption, at));
  if (provider === "youtube" && text) {
    for (const [field, value] of [["title", text.title], ["caption", text.description]] as const) {
      if (/[<>]/.test(value)) {
        await step(`${at}.${field}`, () => {
          throw validationError(`${at}.${field}`, `YouTube does not accept "<" or ">" in a ${field === "title" ? "title" : "description"}; remove them from this target's ${field}`);
        });
      }
    }
  }

  const stored = settings ? storedSettings(provider, settings, input.ai_generated === true) : null;
  const isStory = provider === "instagram" && stored?.ig_type === "story";
  tp.text = publishedText({ provider, title: text?.title ?? null, description: text?.description ?? (target.caption ?? input.caption), settings: stored });
  // An Instagram Story publishes no caption, so its length does not matter; the caller is told.
  if (isStory) tp.warnings.push("Instagram Stories show no caption, so this caption will not appear on the Story.");
  const tooLong = isStory ? null : captionProblem(provider, tp.text);
  if (tooLong) {
    await step(`${at}.${tooLong.field}`, () => {
      throw apiError("caption_too_long", { platform: PLATFORM_LABELS[provider], account_id: account.id, ...tooLong });
    });
  }

  if (ctx.uploadOk) {
    if (!input.allow_duplicate) await step(`${at}.account_id`, () => checkDuplicate(actor.teamId, input.upload_id, account));
    if (provider === "x") await step(`${at}.account_id`, () => checkXAcrossAccounts(actor.teamId, input.upload_id, account));
  }
  if (ctx.scheduledFor) {
    await step(`${at}.account_id`, () => checkAccountCap(account, ctx.scheduledFor!));
    if (ctx.collect) tp.postsRemaining = await postsRemainingToday(account, ctx.scheduledFor);
  }

  tp.needsChoices = needsChoicesFor(provider, settings ?? target.settings ?? {});
  if (!settings || !text || !ctx.scheduledFor || !ctx.uploadOk || tp.errors.length > 0) return;

  const column = PLATFORM_SETTINGS_COLUMNS[provider];
  tp.values = {
    user_id: account.user_id,
    team_id: actor.teamId,
    upload_id: input.upload_id,
    provider,
    platform_account_id: account.id,
    title: text.title,
    description: text.description,
    privacy_status: provider === "youtube" && typeof settings.privacy_status === "string" ? settings.privacy_status : "private",
    scheduled_for: ctx.scheduledFor.toISOString(),
    source: ctx.source,
    created_by_key_id: actor.keyId ?? null,
    created_by_client_id: actor.clientId ?? null,
    needs_choices: tp.needsChoices,
    ...(stored && column ? { [column]: stored } : {}),
  };
}

const LOW_REMAINING = 5;
const READ_KEY_WARNING = "This key can check posts but cannot create them.";

/** Plain-language notes for one target: why it waits for approval, what is left to choose, what was not checked. */
function targetWarnings(
  actor: Actor,
  tp: TargetPlan,
  ctx: { autoEligible: boolean; selfEligible: boolean; upload: UploadRow | null },
): string[] {
  const account = tp.account;
  if (!account) return [];
  const label = PLATFORM_LABELS[account.provider];
  const out: string[] = [];
  if (actor.mode === "read") out.push(READ_KEY_WARNING);
  if (!ctx.autoEligible) {
    if (publishModeFor(account.provider, actor.teamId) !== "auto") {
      out.push(`${label} posts made through the API wait until the person who connected the account approves them in Clip Dash.`);
    } else if (actor.mode === "prepare") {
      out.push(`This key's mode is "${actor.mode}", so its posts wait until the person who connected the account approves them in Clip Dash.`);
    }
    if (tp.needsChoices.includes("tiktok")) {
      out.push("TikTok's privacy, interaction and branded-content choices are made by the person on the approval page.");
    } else if (tp.needsChoices.length > 0) {
      const fields = tp.needsChoices.map((n) => `settings.${n}`).join(", ");
      out.push(`Not set: ${fields}. The person approving will choose on the approval page, or send ${tp.needsChoices.length > 1 ? "them" : "it"} now.`);
    }
    if (ctx.selfEligible) {
      out.push("Another post in this request needs approval, and a post group is approved as a whole, so this post waits for approval too.");
    }
  }
  if (ctx.upload && (ctx.upload.duration_seconds === null || ctx.upload.duration_seconds === undefined)) {
    out.push(`Clip Dash could not read this video's length, so check that it is within ${label}'s length limit.`);
  }
  if (tp.postsRemaining !== null && tp.postsRemaining > 0 && tp.postsRemaining <= LOW_REMAINING) {
    out.push(`Only ${tp.postsRemaining} more posts fit on this account within 24 hours of the scheduled time.`);
  }
  return out;
}

// ---- Validate and create ----

export type CreatePostOptions = { idempotencyKey?: string | null; source?: "api" | "mcp" };

/** Every problem createPost would refuse, per target, plus warnings. Writes nothing; read keys may call it. */
export async function validatePost(actor: Actor, input: CreatePostInput): Promise<PostValidation> {
  const plan = await planPost(actor, input, true, "api");
  // The key's posts-per-day bucket, read without using any of it.
  const left = await rateRemaining(actorKey(actor), "posts");
  if (left && left.remaining < input.targets.length) {
    const r = { allowed: false, limit: RATE_LIMITS.posts.max, remaining: left.remaining, resetAt: left.resetAt,
      retryAfter: Math.max(Math.ceil((Date.parse(left.resetAt) - Date.now()) / 1000), 1) };
    await check(true, plan.errors, "targets", () => enforce(r, "posts"));
  }
  return {
    valid: plan.errors.length === 0 && plan.targets.every((t) => t.errors.length === 0),
    will_need_approval: !plan.autoEligible,
    posts_remaining_today: left ? left.remaining : null,
    errors: plan.errors,
    targets: plan.targets.map((t) => ({
      account_id: t.accountId,
      platform: t.account?.provider ?? null,
      errors: t.errors,
      warnings: t.warnings,
      needs_approval_choices: t.needsChoices,
      posts_remaining: t.postsRemaining,
      published_text: t.text,
    })),
  };
}

/** How long a create waits for the approval email before answering (the email never fails the request). */
const NOTIFY_WAIT_MS = 5_000;

async function notifyWithinLimit(groupId: string, userId: string, keyName: string | null): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<void>((resolve) => { timer = setTimeout(resolve, NOTIFY_WAIT_MS); });
  try {
    await Promise.race([notifyApprovalNeeded(groupId, userId, keyName), timeout]);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Creates one group from the request: every check of planPost, then the posts-per-day bucket,
 * then one insert of all rows. Pending groups are audit-logged and the approver is emailed. The
 * same Idempotency-Key with the same body returns the stored group with replayed: true.
 */
export async function createPost(
  actor: Actor,
  input: CreatePostInput,
  opts: CreatePostOptions = {},
): Promise<{ group: PostGroupView; replayed: boolean }> {
  requireMode(actor, "create posts");
  const source = opts.source ?? "api";
  const { result, replayed } = await withIdempotency({ teamId: actor.teamId, actorId: actorKey(actor) }, opts.idempotencyKey, input, async () => {
    const plan = await planPost(actor, input, false, source);
    enforce(await rateLimit(actorKey(actor), "posts", plan.targets.length), "posts");

    const groupId = randomUUID();
    const status = plan.autoEligible ? "scheduled" : "pending_approval";
    const pendingSince = plan.autoEligible ? null : new Date(plan.now).toISOString();
    const rows = plan.targets.map((t) => ({ ...t.values!, group_id: groupId, status, pending_since: pendingSince }));

    // One statement: the group is stored whole or not at all.
    const { data, error } = await supabaseAdmin.from("scheduled_posts").insert(rows).select(POST_COLUMNS);
    if (error) throw new Error(`post insert failed: ${error.code ?? ""} ${error.message ?? ""}`.trim());
    const order = new Map(plan.targets.map((t) => [t.accountId, t.index]));
    const stored = ((data ?? []) as PostRow[]).sort(
      (a, b) => (order.get(a.platform_account_id ?? "") ?? 0) - (order.get(b.platform_account_id ?? "") ?? 0),
    );
    const warnings = Object.fromEntries(stored.map((r) => [r.id, plan.targets[order.get(r.platform_account_id ?? "") ?? 0].warnings]));

    const n = rows.length;
    await audit(auditEntryFor(actor, "post_created", "ok", { type: "post_group", id: groupId }, `${n} post${n === 1 ? "" : "s"}, ${status}`));
    if (!plan.autoEligible) await notifyWithinLimit(groupId, actor.userId, actor.keyName);
    return toGroupView(groupId, stored, warnings);
  });
  return { group: result, replayed };
}

// ---- Reading ----
// A row is visible when it is in the actor's team and on an account in the actor's set (its own
// user's accounts, narrowed by the key's allow-list), whoever created it. Anything else, including
// a malformed id, is post_not_found / group_not_found, so nothing reveals that a row exists.

const isUuid = (v: string) => z.uuid().safeParse(v).success;

/** Ids of the accounts whose posts the actor can see (every platform, even ones that are off). */
async function visibleAccountIds(actor: Actor): Promise<string[]> {
  return (await loadActorAccounts(actor)).map((a) => a.id);
}

/** The actor's posts, newest first, filtered by status (API names), platform and created_at >= since. */
export async function listPosts(actor: Actor, query: ListPostsInput): Promise<Page<PostView, "posts">> {
  const accountIds = await visibleAccountIds(actor);
  if (accountIds.length === 0) {
    if (query.cursor) decodeCursor(query.cursor);
    return { posts: [], next_cursor: null };
  }
  const base = () => {
    let q = supabaseAdmin.from("scheduled_posts").select(POST_COLUMNS).eq("team_id", actor.teamId).in("platform_account_id", accountIds);
    if (query.status) q = q.eq("status", query.status === "processing" ? "ig_processing" : query.status);
    if (query.platform) q = q.eq("provider", query.platform);
    // The caller's instant in UTC (any offset was accepted), so it compares as a time.
    if (query.since) q = q.gte("created_at", new Date(query.since).toISOString());
    return q;
  };
  const { rows, next_cursor } = await keysetPage<PostRow>(base, { limit: query.limit ?? 25, cursor: query.cursor ?? null });
  return { posts: rows.map((r) => toPostView(r)), next_cursor };
}

/** The stored row and its account, if the actor can see it; else post_not_found. */
async function loadVisiblePost(actor: Actor, postId: string): Promise<{ row: PostRow; account: AccountRow }> {
  if (!isUuid(postId)) throw apiError("post_not_found", { post_id: postId });
  const [found, accounts] = await Promise.all([
    supabaseAdmin.from("scheduled_posts").select(POST_COLUMNS).eq("id", postId).eq("team_id", actor.teamId).maybeSingle<PostRow>(),
    loadActorAccounts(actor),
  ]);
  if (found.error) throw new Error(`post lookup failed: ${found.error.code ?? ""}`.trim());
  const row = found.data;
  const account = row ? accounts.find((a) => a.id === row.platform_account_id) : undefined;
  if (!row || !account) throw apiError("post_not_found", { post_id: postId });
  return { row, account };
}

export async function getPost(actor: Actor, postId: string): Promise<PostView> {
  return toPostView((await loadVisiblePost(actor, postId)).row);
}

/** The group's posts the actor can see (oldest first), with one status for them. */
export async function getPostGroup(actor: Actor, groupId: string): Promise<PostGroupView> {
  if (!isUuid(groupId)) throw apiError("group_not_found", { group_id: groupId });
  const accountIds = await visibleAccountIds(actor);
  if (accountIds.length === 0) throw apiError("group_not_found", { group_id: groupId });
  const { data, error } = await supabaseAdmin
    .from("scheduled_posts")
    .select(POST_COLUMNS)
    .eq("group_id", groupId)
    .eq("team_id", actor.teamId)
    .in("platform_account_id", accountIds)
    .order("created_at", { ascending: true })
    .order("id", { ascending: true });
  if (error) throw new Error(`post group lookup failed: ${error.code ?? ""}`.trim());
  const rows = (data ?? []) as PostRow[];
  if (rows.length === 0) throw apiError("group_not_found", { group_id: groupId });
  return toGroupView(groupId, rows);
}
