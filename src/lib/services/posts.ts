// Posts made through the API. One create call = one group: a server-generated group_id and one
// scheduled_posts row per target, written in a single insert. Status is decided for the whole
// group: every row is `scheduled` only if every target is auto-eligible (isAutoEligible);
// otherwise every row is `pending_approval` and waits for the person who connected the accounts.
// Identity (user, team, key) comes only from the actor. Views never carry tokens, storage paths
// or signed URLs.
import { randomUUID } from "node:crypto";
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { ONE_ACCOUNT_PER_POST } from "@/lib/accountLimits";
import { getPostUrl } from "@/lib/postLinks";
import { humanizePostError } from "@/lib/postErrorMessages";
import { checkCantPostTwice, retryMode, retryNeedsConfirm } from "@/lib/postingRules";
import { renderGate } from "@/lib/renderGate";
import { PLATFORM_SETTINGS_COLUMNS } from "@/lib/scheduledPostSettings";
import { decodeCursor, keysetPage } from "@/lib/apiV1/cursor";
import { ApiError, apiError, isApiError, type Issue } from "@/lib/apiV1/errors";
import { isUuid, validationError } from "@/lib/apiV1/parse";
import { checkTargetSettings } from "@/lib/apiV1/platformSettings";
import { NEVER_AUTO_PLATFORMS, publishModeFor } from "@/lib/apiV1/rollout";
import { checkScheduledFor, resolveScheduleTime } from "@/lib/apiV1/schedule";
import { PLATFORM_LABELS, type CreatePostInput, type ListPostsInput, type Platform, type UpdatePostInput } from "@/lib/apiV1/schemas";
import { GROUP_STATUSES, type Page, type PostGroupView, type PostValidation, type PostView } from "@/lib/apiV1/responses";
import { approvalUrl } from "@/lib/apiV1/urls";
import { actorKey, requireMode, type Actor } from "@/lib/auth/actor";
import { loadActorAccounts, requireActorAccounts, requirePlatformOn, type AccountRow } from "./accounts";
import { notifyWithinLimit } from "./approvalEmail";
import { audit, auditEntryFor } from "./audit";
import { withIdempotency } from "./idempotency";
import { PENDING_APPROVAL_DAYS, RATE_LIMITS, checkAccountCap, checkYouTubeLimits, enforce, postsRemainingToday, rateLimit, rateRemaining } from "./limits";
import { captionProblem, composedText, publishedText, type ComposedText, type PublishedText } from "./postPreview";
import { loadTicket, loadUpload, uploadView, type UploadRow } from "./uploadTickets";
import { POST_COLUMNS, isMissingColumn, needsChoicesFor, pendingAgain, rowNeedsChoices, rowSettings, skippedApproval, type PostRow, type Settings } from "./postRows";

// This module must not import approvals.ts (approvals.ts imports this one); shared row helpers live
// in postRows.ts and the approval email in approvalEmail.ts. Re-exported for existing importers:
export { POST_COLUMNS, NOT_SKIPPED_APPROVAL_FILTER, isMissingColumn, pendingAgain, rowNeedsChoices, rowSettings, skippedApproval, type PostRow } from "./postRows";
export { notifyWithinLimit } from "./approvalEmail";

// ---- Rows and views (shared with reading, editing and approval) ----

export type GroupStatus = (typeof GROUP_STATUSES)[number];

/** A stored timestamp as UTC ISO for display only (never for filters or comparisons). */
const toIso = (t: string | null | undefined): string | null => (t && !Number.isNaN(Date.parse(t)) ? new Date(t).toISOString() : (t ?? null));

/** A stored status by the name the API uses (the worker's ig_processing is "processing"). */
const apiStatus = (status: string): string => (status === "ig_processing" ? "processing" : status);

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
    status: apiStatus(row.status) as PostView["status"],
    title: supplied.title,
    caption: supplied.caption,
    published_text: publishedText({ provider, title: row.title ?? null, description: row.description ?? null, settings: rowSettings(row) }),
    scheduled_for: toIso(row.scheduled_for),
    posted_at: toIso(row.posted_at),
    error: row.status === "failed" ? humanizePostError(row.provider, row.last_error) : null,
    platform_post_id: row.platform_post_id ?? null,
    post_url: getPostUrl(row.provider, row.platform_post_id ?? null, { youtubeIsShort: row.youtube_settings?.is_short === true }),
    approval_required: row.status === "pending_approval",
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
 * person to choose. TikTok, YouTube, LinkedIn and Pinterest never qualify. The same test is used at creation and at edit time.
 */
export function isAutoEligible(actor: Actor, account: { id: string; provider: Platform }, needsChoices: string[]): boolean {
  if (NEVER_AUTO_PLATFORMS.includes(account.provider) || needsChoices.length > 0) return false;
  if (actor.mode !== "auto") return false;
  if (actor.allowedAccountIds !== null && !actor.allowedAccountIds.includes(account.id)) return false;
  return publishModeFor(account.provider, actor.teamId) === "auto";
}

// ---- Field mapping ----

/** The settings key each platform's AI label is stored under (as src/lib/postOptions.ts reads it). */
export const AI_LABEL_KEYS: Partial<Record<Platform, string>> = {
  tiktok: "aigc_disclosure",
  youtube: "contains_synthetic_media",
  instagram: "ai_generated",
  x: "made_with_ai",
  pinterest: "ai_generated",
};

/** The validated settings as stored: YouTube's privacy goes to its column, Instagram's type defaults to Reel, AI label added. Null when empty. */
function storedSettings(provider: Platform, settings: Settings, aiGenerated: boolean): Settings | null {
  const out: Settings = { ...settings };
  if (provider === "youtube") delete out.privacy_status;
  if (provider === "instagram" && out.ig_type === undefined) out.ig_type = "reel";
  const aiKey = AI_LABEL_KEYS[provider];
  if (aiGenerated && aiKey) out[aiKey] = true;
  return Object.keys(out).length > 0 ? out : null;
}

/** A field's error path: `targets.N.<field>` when creating, the bare field when editing (`at` null). */
const fieldPath = (at: string | null, field: string) => (at ? `${at}.${field}` : field);

/**
 * The row's title and description columns. YouTube needs a title. LinkedIn publishes
 * title + caption, and the title also names the video there, so a LinkedIn target without a title
 * stores its caption as the title and an empty description. `at` is the target's path when
 * creating, null when editing.
 */
export function rowText(provider: Platform, title: string | undefined, caption: string, at: string | null): { title: string; description: string } {
  const hasTitle = title !== undefined && title.trim() !== "";
  if (provider === "youtube" && !hasTitle) {
    throw validationError(
      fieldPath(at, "title"),
      at ? 'YouTube needs a title: send "title" for the whole post, or "title" on this target' : "YouTube needs a title, so it cannot be empty",
    );
  }
  if (provider === "linkedin" && !hasTitle) {
    if (caption.trim() === "") {
      throw validationError(fieldPath(at, "caption"), `LinkedIn needs some text: send a caption or a title${at ? " for this target" : ""}`);
    }
    return { title: caption, description: "" };
  }
  // Only YouTube requires a title. Without one the others store "", as the website does.
  return { title: title ?? "", description: caption };
}

/** YouTube refuses "<" and ">" in a title or description: one validation error per field that has them. */
export function youtubeBracketErrors(text: { title: string | null; description: string }, at: string | null): ApiError[] {
  return ([["title", text.title], ["caption", text.description]] as const)
    .filter(([, value]) => value !== null && /[<>]/.test(value))
    .map(([field]) =>
      validationError(
        fieldPath(at, field),
        `YouTube does not accept "<" or ">" in a ${field === "title" ? "title" : "description"}; remove them from ${at ? "this target's" : "the"} ${field}`,
      ),
    );
}

/** caption_too_long for the first limit the composed (uncut) text breaks. An Instagram Story publishes no caption, so it never is. */
export function captionTooLongError(provider: Platform, accountId: string, text: ComposedText, settings: Settings | null): ApiError | null {
  if (provider === "instagram" && settings?.ig_type === "story") return null;
  const problem = captionProblem(provider, text);
  return problem ? apiError("caption_too_long", { platform: PLATFORM_LABELS[provider], account_id: accountId, ...problem }) : null;
}

// ---- Checks ----

/** The upload, if it belongs to the team and its video can be posted. */
export async function usableUpload(teamId: string, uploadId: string): Promise<UploadRow> {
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
  // A render still running within the worker's 20 minutes is "not ready"; one past them (the worker
  // fails it, src/lib/renderGate.ts) or one that failed is gone until its captions are retried.
  if (upload.render_status === "rendering" && renderGate(upload) === "wait") throw apiError("upload_not_ready", { upload_id: uploadId, status: "rendering" });
  if (upload.render_status) throw apiError("upload_deleted", { upload_id: uploadId, status: "render_failed" });
  return upload;
}

/**
 * duplicate_post when this (upload, account) pair already has a post in this team that did not fail.
 * `excludePostIds`: the posts being checked themselves (an approval re-checks stored rows).
 * `createdAfter` (approval only): count only posts created after that stored time, compared as
 * instants (a post at the same instant counts as earlier). A duplicate that already existed when
 * the approved post was created was allowed then (allow_duplicate) or would have been refused.
 */
export async function checkDuplicate(
  teamId: string,
  uploadId: string,
  account: { id: string },
  excludePostIds: string[] = [],
  createdAfter: string | null = null,
): Promise<void> {
  let q = supabaseAdmin
    .from("scheduled_posts")
    .select("id, status, created_at")
    .eq("team_id", teamId)
    .eq("upload_id", uploadId)
    .eq("platform_account_id", account.id)
    .neq("status", "failed");
  if (excludePostIds.length) q = q.not("id", "in", `(${excludePostIds.join(",")})`);
  // With createdAfter the newest post decides: if it is not later, none is. An unreadable time counts every post.
  const after = createdAfter === null ? NaN : Date.parse(createdAfter);
  const { data, error } = await q
    .order("created_at", { ascending: Number.isNaN(after), nullsFirst: false })
    .limit(1);
  if (error) throw new Error(`duplicate check failed: ${error.code ?? ""}`.trim());
  const existing = (data ?? [])[0] as { id: string; status: string; created_at?: string | null } | undefined;
  if (existing && !Number.isNaN(after) && !(Date.parse(existing.created_at ?? "") > after)) return;
  if (existing) {
    throw apiError("duplicate_post", { account_id: account.id, existing_post_id: existing.id, existing_status: existing.status });
  }
}

/**
 * x_duplicate_across_accounts when the upload already has a post in this team that did not fail on
 * another (or a disconnected) X account. Team-scoped, like checkDuplicate: another team's posts are
 * never revealed (and an upload is only ever posted by its own team).
 */
export async function checkXAcrossAccounts(teamId: string, uploadId: string, account: { id: string }): Promise<void> {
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
  // The other post may be on a teammate's X account, which the caller cannot see: its id is not given.
  if ((data ?? []).length > 0) throw apiError("x_duplicate_across_accounts", { account_id: account.id });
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
 * the account's cap); YouTube's daily limits. `collect: false` throws the first problem;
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
  if (youtubeRows > 0 && scheduledFor) {
    const at = Array.from({ length: youtubeRows }, () => scheduledFor);
    await check(collect, errors, "targets", () => checkYouTubeLimits(actor.teamId, at, { drafts: true }));
  }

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
    for (const e of youtubeBracketErrors(text, at)) await step(at, () => { throw e; });
  }

  const stored = settings ? storedSettings(provider, settings, input.ai_generated === true) : null;
  const rowIn = { provider, title: text?.title ?? null, description: text?.description ?? (target.caption ?? input.caption), settings: stored };
  tp.text = publishedText(rowIn);
  // An Instagram Story publishes no caption, so its length does not matter; the caller is told.
  if (provider === "instagram" && stored?.ig_type === "story") tp.warnings.push("Instagram Stories show no caption, so this caption will not appear on the Story.");
  const tooLong = captionTooLongError(provider, account.id, composedText(rowIn), stored);
  if (tooLong) await step(`${at}.${String(tooLong.details?.field)}`, () => { throw tooLong; });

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

/**
 * The video may have been deleted between the checks and the insert. Deleting one marks the upload
 * and then looks for posts (src/lib/uploadDeletion.ts), so with this second look one of the two
 * always sees the other: the new group is then removed and the caller gets upload_deleted. When the
 * upload can't be read, the posts stay, as on the website.
 */
async function undoIfVideoGone(teamId: string, groupId: string, uploadId: string): Promise<void> {
  const { data, error } = await supabaseAdmin.from("uploads").select("storage_deleted").eq("id", uploadId).maybeSingle<{ storage_deleted: boolean | null }>();
  if (error) console.error("[posts] second upload lookup failed", error.code ?? "");
  if (data?.storage_deleted !== true) return;
  const { error: removeError } = await supabaseAdmin.from("scheduled_posts").delete().eq("group_id", groupId).eq("team_id", teamId);
  if (removeError) console.error("[posts] could not remove posts without a video", removeError.code ?? "");
  throw apiError("upload_deleted", { upload_id: uploadId });
}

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
    // For a read-only key too: valid means the content would be accepted (each target says the key cannot create).
    valid: plan.errors.length === 0 && plan.targets.every((t) => t.errors.length === 0),
    approval_required: !plan.autoEligible,
    key_posts_remaining_today: left ? left.remaining : null,
    errors: plan.errors,
    targets: plan.targets.map((t) => ({
      account_id: t.accountId,
      platform: t.account?.provider ?? null,
      errors: t.errors,
      warnings: t.warnings,
      needs_choices: t.needsChoices,
      posts_remaining: t.postsRemaining,
      published_text: t.text,
    })),
  };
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
    await undoIfVideoGone(actor.teamId, groupId, input.upload_id);
    const order = new Map(plan.targets.map((t) => [t.accountId, t.index]));
    const stored = ((data ?? []) as PostRow[]).sort(
      (a, b) => (order.get(a.platform_account_id ?? "") ?? 0) - (order.get(b.platform_account_id ?? "") ?? 0),
    );
    const warnings = Object.fromEntries(stored.map((r) => [r.id, plan.targets[order.get(r.platform_account_id ?? "") ?? 0].warnings]));

    const n = rows.length;
    await audit(auditEntryFor(actor, "post_created", "ok", { type: "post_group", id: groupId }, `${n} post${n === 1 ? "" : "s"}, ${status}`));
    if (!plan.autoEligible) await notifyWithinLimit(groupId, actor.keyName);
    return toGroupView(groupId, stored, warnings);
  });
  return { group: result, replayed };
}

// ---- Reading ----
// A row is visible when it is in the actor's team and on an account in the actor's set (its own
// user's accounts, narrowed by the key's allow-list), whoever created it. Anything else, including
// a malformed id, is post_not_found / group_not_found, so nothing reveals that a row exists.

/** post_not_found / group_not_found, with the approval window their messages mention. */
export const postNotFound = (postId: string) => apiError("post_not_found", { post_id: postId, pending_days: PENDING_APPROVAL_DAYS });
export const groupNotFound = (groupId: string) => apiError("group_not_found", { group_id: groupId, pending_days: PENDING_APPROVAL_DAYS });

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
async function loadVisiblePost(actor: Actor, postId: string, columns: string = POST_COLUMNS): Promise<{ row: PostRow; account: AccountRow }> {
  if (!isUuid(postId)) throw postNotFound(postId);
  const [found, accounts] = await Promise.all([
    supabaseAdmin.from("scheduled_posts").select(columns).eq("id", postId).eq("team_id", actor.teamId).maybeSingle<PostRow>(),
    loadActorAccounts(actor),
  ]);
  if (found.error) throw new Error(`post lookup failed: ${found.error.code ?? ""}`.trim());
  const row = found.data;
  const account = row ? accounts.find((a) => a.id === row.platform_account_id) : undefined;
  if (!row || !account) throw postNotFound(postId);
  return { row, account };
}

export async function getPost(actor: Actor, postId: string): Promise<PostView> {
  return toPostView((await loadVisiblePost(actor, postId)).row);
}

/** The group's posts the actor can see (oldest first), with one status for them. */
export async function getPostGroup(actor: Actor, groupId: string): Promise<PostGroupView> {
  if (!isUuid(groupId)) throw groupNotFound(groupId);
  const accountIds = await visibleAccountIds(actor);
  if (accountIds.length === 0) throw groupNotFound(groupId);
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
  if (rows.length === 0) throw groupNotFound(groupId);
  return toGroupView(groupId, rows);
}

// ---- Editing, cancelling, retrying ----
// Every write is conditional on the status the decision was made on, so a worker claim or an
// approval landing in between is never overwritten; a write that changed no row is a conflict
// error, never a success. Every change is audit-logged.

const EDITABLE_STATUSES: readonly string[] = ["pending_approval", "scheduled"];
// A website draft cannot be edited through the API, but it can be cancelled.
const CANCELLABLE_STATUSES: readonly string[] = ["pending_approval", "scheduled", "draft"];

/**
 * Refuses a text-only post made on the website (its words live in text_post_content, and it has no
 * video). Editing the caption would change nothing that is published, and there is nothing to
 * upload again: only the website can do both. The row must be read with every column ("*"): naming
 * post_type fails the whole read on a database from before supabase/migrations/20260413000001_text_posts.sql,
 * where no such post exists.
 */
function refuseTextPost(row: PostRow, code: "post_not_editable" | "post_not_retryable"): void {
  const { post_type, text_post_content } = row as PostRow & { post_type?: unknown; text_post_content?: unknown };
  if (post_type !== "text" && !(row.upload_id == null && text_post_content != null)) return;
  throw apiError(code, { post_id: row.id, status: apiStatus(row.status), reason: "text_post" });
}

/** After a conditional write changed nothing: post_not_found if the row is gone, else `code` with its current status. */
async function conflictError(actor: Actor, postId: string, code: "post_not_editable" | "post_not_retryable"): Promise<ApiError> {
  const { data, error } = await supabaseAdmin.from("scheduled_posts").select("status").eq("id", postId).eq("team_id", actor.teamId).maybeSingle<{ status: string }>();
  if (error) throw new Error(`post lookup failed: ${error.code ?? ""}`.trim());
  return data ? apiError(code, { post_id: postId, status: apiStatus(data.status) }) : postNotFound(postId);
}

/**
 * The row's title and description after an edit, mapped as create maps them (rowText); a field not
 * sent keeps its current value. A stored null title stays null where no title is required.
 */
function editedText(row: PostRow, provider: Platform, title: string | undefined, caption: string | undefined): { title: string | null; description: string } {
  const current = callerText(row);
  const nextTitle = title ?? current.title;
  const nextCaption = caption ?? current.caption;
  if (nextTitle === null && provider !== "linkedin" && provider !== "youtube") return { title: null, description: nextCaption };
  return rowText(provider, nextTitle ?? undefined, nextCaption, null);
}

/** Problems with edited text: YouTube's angle brackets, a website override that would hide the edit, the platform's limits. */
function checkEditedText(row: PostRow, account: AccountRow, text: { title: string | null; description: string }, field: "title" | "caption"): void {
  const provider = account.provider;
  if (provider === "youtube") {
    const [bracket] = youtubeBracketErrors(text, null);
    if (bracket) throw bracket;
  }
  const settings = rowSettings(row);
  const published = (t: { title: string | null; description: string | null }, s: Settings | null) =>
    JSON.stringify(publishedText({ provider, title: t.title, description: t.description, settings: s }));
  const plainSettings = settings ? { ...settings, title_override: undefined, description_override: undefined } : null;
  // The edit would change what is published without the website's per-platform text, but not with it.
  if (published(text, settings) === published(row, settings) && published(text, plainSettings) !== published(row, plainSettings)) {
    throw validationError(
      field,
      `this post's ${PLATFORM_LABELS[provider]} text was set separately on the Clip Dash website, so this change would not be published. Change it on the website, or cancel this post and create a new one`,
    );
  }
  const tooLong = captionTooLongError(provider, account.id, composedText({ provider, title: text.title, description: text.description, settings }), settings);
  if (tooLong) throw tooLong;
}

/** True for a post or draft made on the website (source "web", or none on a legacy row). */
const madeOnWebsite = (row: PostRow): boolean => row.source !== "api" && row.source !== "mcp";

type EditPlan = { values: Record<string, unknown>; changed: string[]; backToPending: boolean };

/** What an edit writes, or null when it changes nothing. Throws for a status, platform, text or time it may not take. */
async function planEdit(actor: Actor, row: PostRow, account: AccountRow, input: UpdatePostInput): Promise<EditPlan | null> {
  if (!EDITABLE_STATUSES.includes(row.status)) throw apiError("post_not_editable", { post_id: row.id, status: apiStatus(row.status) });
  refuseTextPost(row, "post_not_editable");
  requirePlatformOn(actor, account);
  const now = Date.now();
  const values: Record<string, unknown> = {};
  const changed: string[] = [];

  const caption = input.caption ?? input.description;
  if (caption !== undefined || input.title !== undefined) {
    const text = editedText(row, account.provider, input.title, caption);
    if (text.title !== (row.title ?? null) || text.description !== (row.description ?? "")) {
      checkEditedText(row, account, text, caption !== undefined ? "caption" : "title");
      Object.assign(values, { title: text.title, description: text.description });
      changed.push("text");
    }
  }
  if (input.scheduled_for !== undefined && Date.parse(input.scheduled_for) !== Date.parse(row.scheduled_for ?? "")) {
    const at = checkScheduledFor(input.scheduled_for, now, "scheduled_for");
    await checkAccountCap(account, at, [row.id]);
    if (account.provider === "youtube" && !madeOnWebsite(row)) {
      // A YouTube post that moves always waits for approval again (below), so the drafts count.
      await checkYouTubeLimits(actor.teamId, [at], { drafts: true, excludePostIds: [row.id] });
    }
    values.scheduled_for = at.toISOString();
    changed.push("scheduled_for");
  }
  if (changed.length === 0) return null;

  // Any edit of a pending row restarts its pending_since: its 7-day clock, and the value an approval
  // page loaded earlier must match (so that page cannot write back an old time or approve old text).
  // On a scheduled row, a prepare key's change always goes back to approval, the time included:
  // nothing such a key does may publish at a time, or with a text, that no person approved. With an
  // auto key a time change keeps the status, except on NEVER_AUTO_PLATFORMS, whose rules want a person
  // to agree to every post as it goes out; and a text change takes the row back to approval unless
  // it could skip approval now, as at creation (then it is no longer "approved" by anyone). A website
  // post whose text an assistant changed always goes back to a person, whatever the key's mode: the
  // worker's claim-time check cannot tell that its content now came from a key.
  let backToPending = false;
  const nowIso = new Date(now).toISOString();
  if (row.status === "pending_approval") {
    values.pending_since = nowIso;
  } else if (changed.includes("text") || actor.mode !== "auto" || NEVER_AUTO_PLATFORMS.includes(account.provider)) {
    const needs = rowNeedsChoices(row);
    if (!madeOnWebsite(row) && isAutoEligible(actor, account, needs)) {
      Object.assign(values, { approved_at: null, approved_by: null });
    } else {
      backToPending = true;
      Object.assign(values, pendingAgain(row, nowIso, needs));
    }
  }
  return { values, changed, backToPending };
}

/**
 * Changes a post's caption (alias description), title and/or scheduled_for while it is
 * pending_approval or scheduled. See planEdit for the status rules. Nothing to change returns the
 * post as it is, without writing.
 */
export async function updatePost(actor: Actor, postId: string, input: UpdatePostInput): Promise<PostView> {
  return (await editPost(actor, postId, input)).post;
}

/** updatePost, plus what it changed ("text", "scheduled_for"); [] when there was nothing to change and nothing was written. */
export async function editPost(actor: Actor, postId: string, input: UpdatePostInput): Promise<{ post: PostView; changed: string[] }> {
  requireMode(actor, "change posts");
  // A second pass only when the row changed between the read and the write (decided again on its new
  // state). The write matches the status, title and description that were read, so a concurrent
  // claim, approval or other edit is never overwritten with text computed from an older read.
  for (let attempt = 0; attempt < 2; attempt++) {
    const { row, account } = await loadVisiblePost(actor, postId, "*");
    const plan = await planEdit(actor, row, account, input);
    if (!plan) return { post: toPostView(row), changed: [] };
    let q = supabaseAdmin.from("scheduled_posts").update(plan.values).eq("id", row.id).eq("team_id", actor.teamId).eq("status", row.status);
    q = row.title == null ? q.is("title", null) : q.eq("title", row.title);
    q = row.description == null ? q.is("description", null) : q.eq("description", row.description);
    const { data, error } = await q.select(POST_COLUMNS);
    if (error) throw new Error(`post update failed: ${error.code ?? ""}`.trim());
    const updated = ((data ?? []) as PostRow[])[0];
    if (!updated) continue;
    await audit(auditEntryFor(actor, "post_updated", "ok", { type: "post", id: row.id }, `${plan.changed.join(", ")}; ${apiStatus(updated.status)}`));
    if (plan.backToPending && updated.group_id) await notifyWithinLimit(updated.group_id, actor.keyName);
    return { post: toPostView(updated), changed: plan.changed };
  }
  throw await conflictError(actor, postId, "post_not_editable");
}

/**
 * Deletes a pending_approval, scheduled or draft post (as the website's cancel does). A prepare key
 * may only cancel posts made through the API or MCP, never a person's own from the website. The
 * upload stays for the nightly cleanup.
 */
export async function cancelPost(actor: Actor, postId: string): Promise<{ id: string; deleted: true }> {
  requireMode(actor, "cancel posts");
  const { row } = await loadVisiblePost(actor, postId);
  if (!CANCELLABLE_STATUSES.includes(row.status)) throw apiError("post_not_editable", { post_id: row.id, status: apiStatus(row.status) });
  if (actor.mode !== "auto" && madeOnWebsite(row)) {
    throw apiError("post_not_editable", { post_id: row.id, status: apiStatus(row.status), reason: "made_on_website" });
  }
  const { data, error } = await supabaseAdmin
    .from("scheduled_posts")
    .delete()
    .eq("id", row.id)
    .eq("team_id", actor.teamId)
    .in("status", [...CANCELLABLE_STATUSES])
    .select("id");
  if (error) throw new Error(`post delete failed: ${error.code ?? ""}`.trim());
  if (!data || data.length === 0) throw await conflictError(actor, row.id, "post_not_editable");
  await audit(auditEntryFor(actor, "post_cancelled", "ok", { type: "post", id: row.id }, `was ${apiStatus(row.status)}`));
  return { id: row.id, deleted: true };
}

/**
 * Retries a failed post now: scheduled_for becomes now (the time it really goes out, which the
 * caps count). Checks that the platform is not off, the video is still there, the account's cap and
 * (YouTube) the daily limits at now, then spends one post of the key's posts-per-day allowance.
 * With a prepare key it always goes to pending_approval, whoever made it and even if a person
 * approved it before: they approved another time. With an auto key, a post a person approved, or
 * one made on the website, goes back to scheduled without a new approval, and an API post that
 * skipped approval goes to scheduled only if it could skip it now (isAutoEligible), else to
 * pending_approval. On NEVER_AUTO_PLATFORMS an auto key's retry goes to pending_approval too. The
 * approver is emailed about a post that waits.
 *
 * A post is never sent twice, as on the website (PATCH /api/scheduled-posts/[id]/retry): one the
 * platform already holds goes back to processing and is checked on, not uploaded again; one that may
 * already be live is refused, because only a person can look on the platform first.
 */
export async function retryPost(actor: Actor, postId: string): Promise<PostView> {
  requireMode(actor, "retry posts");
  const { row, account } = await loadVisiblePost(actor, postId, "*");
  if (row.status !== "failed") throw apiError("post_not_retryable", { post_id: row.id, status: apiStatus(row.status) });
  refuseTextPost(row, "post_not_retryable");
  requirePlatformOn(actor, account);
  const needs = rowNeedsChoices(row);
  const heldByPlatform = retryMode(row) === "recheck";
  // Asking YouTube or TikTok about a video they already hold publishes nothing, so it needs no approval.
  const publishesAgain = !(heldByPlatform && checkCantPostTwice(account.provider));
  const toPending =
    actor.mode !== "auto" ||
    (skippedApproval(row) && !isAutoEligible(actor, account, needs)) ||
    (NEVER_AUTO_PLATFORMS.includes(account.provider) && publishesAgain);
  if (retryNeedsConfirm(row) || (heldByPlatform && toPending && checkCantPostTwice(account.provider))) {
    throw apiError("post_not_retryable", { post_id: row.id, status: "failed", reason: "may_be_live", platform: PLATFORM_LABELS[account.provider] });
  }
  if (heldByPlatform && !toPending) return checkOnHeldPost(actor, row);
  if (!row.upload_id) throw apiError("upload_deleted", { upload_id: null });
  try {
    await usableUpload(actor.teamId, row.upload_id);
  } catch (e) {
    // The post's own upload is no longer found: its video is gone.
    if (isApiError(e) && e.code === "upload_not_found") throw apiError("upload_deleted", { upload_id: row.upload_id });
    throw e;
  }
  const now = new Date();
  const nowIso = now.toISOString();
  await checkAccountCap(account, now, [row.id]);
  if (account.provider === "youtube") await checkYouTubeLimits(actor.teamId, [now], { drafts: toPending, excludePostIds: [row.id] });

  enforce(await rateLimit(actorKey(actor), "posts"), "posts");

  const { data, error } = await supabaseAdmin
    .from("scheduled_posts")
    .update({ last_error: null, scheduled_for: nowIso, ...(toPending ? pendingAgain(row, nowIso, needs) : { status: "scheduled" }) })
    .eq("id", row.id)
    .eq("team_id", actor.teamId)
    .eq("status", "failed")
    .select(POST_COLUMNS);
  if (error) throw new Error(`post retry failed: ${error.code ?? ""}`.trim());
  const updated = ((data ?? []) as PostRow[])[0];
  if (!updated) throw await conflictError(actor, row.id, "post_not_retryable");
  await audit(auditEntryFor(actor, "post_retried", "ok", { type: "post", id: row.id }, apiStatus(updated.status)));
  if (toPending && updated.group_id) await notifyWithinLimit(updated.group_id, actor.keyName);
  return toPostView(updated);
}

/** A retry of a failed post whose upload the platform still holds: back to processing, so the worker asks about it. */
async function checkOnHeldPost(actor: Actor, row: PostRow): Promise<PostView> {
  const { data, error } = await supabaseAdmin
    .from("scheduled_posts")
    .update({ status: "ig_processing", last_error: null, ig_container_created_at: new Date().toISOString() })
    .eq("id", row.id)
    .eq("team_id", actor.teamId)
    .eq("status", "failed")
    .select(POST_COLUMNS);
  if (error) throw new Error(`post retry failed: ${error.code ?? ""}`.trim());
  const updated = ((data ?? []) as PostRow[])[0];
  if (!updated) throw await conflictError(actor, row.id, "post_not_retryable");
  await audit(auditEntryFor(actor, "post_retried", "ok", { type: "post", id: row.id }, apiStatus(updated.status)));
  return toPostView(updated);
}

// ---- Website retries ----

/**
 * For a website retry whose read of the approval columns failed with isMissingColumn: true only
 * when the two columns the approval rule needs (`source`, `approved_at`) are themselves missing,
 * i.e. the Phase 1a migration has not run and every post is a website post. False for anything
 * else (they exist, so some other column is missing; or the probe itself failed): the caller then
 * answers with an error instead of retrying without the approval rule.
 */
export async function approvalColumnsMissing(): Promise<boolean> {
  const { error } = await supabaseAdmin.from("scheduled_posts").select("source, approved_at").limit(1);
  return isMissingColumn(error);
}

/**
 * A Retry on the website of failed posts that skipped approval: each goes to pending_approval at
 * now (as retryPost does when a key could not skip approval now; the website has no key to ask),
 * only while it is still failed, and the person who connected its account is emailed unless
 * `notify` is false. Returns the rows it moved.
 */
export async function retryForApproval(teamId: string, rows: PostRow[], { notify = true }: { notify?: boolean } = {}): Promise<PostRow[]> {
  const nowIso = new Date().toISOString();
  const moved: PostRow[] = [];
  for (const row of rows) {
    const { data, error } = await supabaseAdmin
      .from("scheduled_posts")
      .update({ last_error: null, scheduled_for: nowIso, ...pendingAgain(row, nowIso, rowNeedsChoices(row)) })
      .eq("id", row.id)
      .eq("team_id", teamId)
      .eq("status", "failed")
      .select(POST_COLUMNS);
    if (error) throw new Error(`post retry failed: ${error.code ?? ""}`.trim());
    moved.push(...((data ?? []) as PostRow[]));
  }
  if (!notify) return moved;
  // Each group once; the email goes to whoever connected each row's account.
  for (const groupId of new Set(moved.map((r) => r.group_id).filter((g): g is string => !!g))) await notifyWithinLimit(groupId, null);
  return moved;
}
