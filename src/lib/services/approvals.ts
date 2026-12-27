// The approval flow for posts prepared through the API: the website's approval view, approve and
// reject (session routes under /api/approvals/<groupId>). The "needs your approval" email is in
// approvalEmail.ts (re-exported here).
//
// Who: only the person who connected an account approves or rejects its posts. Every function
// here covers only the group's rows that are `pending_approval` AND on a platform account in the
// session's team connected by the session user. The group's other rows (scheduled, posted, a
// teammate's) are never shown, counted or touched, and a group with none of the approver's
// pending rows is group_not_found, the same as an unknown or foreign group id.
import { createHash } from "node:crypto";
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { appNames } from "@/lib/oauth/appNames";
import { ONE_ACCOUNT_PER_POST } from "@/lib/accountLimits";
import { findPinterestBoard } from "@/lib/pinterestBoardLookup";
import {
  aggregateCreatorInfo,
  tiktokSettingsForAccount,
  tiktokValidationError,
  withBrandedContentRule,
  type TikTokChoices,
  type TtCreatorInfo,
} from "@/lib/tiktokChoices";
import { fetchTikTokCreatorInfo } from "@/lib/tiktokCreatorInfo";
import { isOwnStoragePath } from "@/lib/ownership";
import { getUploadsBucket } from "@/lib/uploadsBucket";
import { apiError, isApiError } from "@/lib/apiV1/errors";
import { isUuid, parseValue, validationError } from "@/lib/apiV1/parse";
import { platformOffReason, publishModeFor } from "@/lib/apiV1/rollout";
import { stableStringify } from "@/lib/apiV1/stableJson";
import {
  ApproveBody, EditPendingPostBody, PLATFORMS, PLATFORM_LABELS, RejectBody, accountDisplayName,
  type ApproveInput, type EditPendingPostInput, type Platform, type RejectInput,
} from "@/lib/apiV1/schemas";
import { PLATFORM_SETTINGS_COLUMNS } from "@/lib/scheduledPostSettings";
import { publishableTitle } from "@/lib/postingRules";
import type { Actor, WebActor } from "@/lib/auth/actor";
import { platformDisabled } from "./accounts";
import { audit, auditEntryFor } from "./audit";
import { PENDING_APPROVAL_DAYS, checkAccountCap, checkYouTubeLimits, rateLimit } from "./limits";
import { composedText, publishedText, type PublishedText } from "./postPreview";
import { POST_COLUMNS, approvalChoices, rowSettings, type PostRow } from "./postRows";
// One direction only: posts.ts never imports this module.
import {
  AI_LABEL_KEYS, captionTooLongError, checkDuplicate, checkXAcrossAccounts, groupNotFound as groupNotFoundError, rowText, usableUpload,
  youtubeBracketErrors,
} from "./posts";
import { numOrNull, rangeReader } from "./uploadTickets";
import { probeMp4 } from "./videoProbe";

// The approval email lives in approvalEmail.ts (posts.ts needs it, and this module needs posts.ts).
export { notifyApprovalNeeded } from "./approvalEmail";

// ---- What the approver sees ----

/**
 * The text as the person can edit it: `title` null where the platform has no title of its own (the
 * stored title is then already part of the caption).
 */
export type EditableText = { title: string | null; caption: string };
/** The API's own values for the choices the person makes, to show as suggestions. Absent = none was sent. */
export type SuggestedChoices = { privacy_status?: "public" | "unlisted" | "private"; made_for_kids?: boolean; board?: { id: string; name: string } };

/** One pending row as it will be published. */
export type ApprovalRowView = {
  post_id: string;
  platform: Platform;
  /** profile_name: the account's name on the platform itself, however the person labelled it here. */
  account: { id: string; display_name: string; profile_name: string | null };
  upload_id: string | null;
  /** The stored title and caption columns. */
  title: string | null;
  caption: string;
  /** Exactly what the platform will receive (after the worker's composition and the uploader's cuts). */
  published_text: PublishedText;
  /** What the page's text editor starts from; null when this post has no text to edit (an Instagram Story). */
  edit_text: EditableText | null;
  /** Whether the post carries the platform's AI-generated label; null where our publisher can't set one. */
  ai_generated: boolean | null;
  /** Why this platform can't be approved now (it was switched off after the post was made), or null. */
  unavailable_reason: string | null;
  scheduled_for: string | null;
  /** "now" when the time has passed (or there is none): approving posts it on the next worker run. */
  posts_when_approved: "now" | "at_time";
  /**
   * Always null: on YouTube and TikTok the approver chooses it, and elsewhere the column's "private"
   * is only its default, which the publisher ignores and which would tell the approver something untrue.
   */
  privacy_status: string | null;
  /** The row's own platform settings (`<platform>_settings`) as stored. */
  settings: Record<string, unknown>;
  /** What the approver must choose: "tiktok", "privacy_status", "made_for_kids", "board_id". */
  needs: string[];
  suggested: SuggestedChoices;
  /** The cover image published with the post (short-lived signed URL), or null when there is none. */
  cover_url: string | null;
  /** True when the post has a cover image that can't be shown here (approval is refused until it can). */
  cover_unavailable: boolean;
};
export type ApprovalUpload = {
  id: string;
  /** Short-lived signed URL for the approver's own preview; null when it can't be given (see preview_unavailable). */
  preview_url: string | null;
  preview_unavailable: "rendering" | "deleted" | "missing" | null;
  duration_seconds: number | null;
  width: number | null;
  height: number | null;
};
export type ApprovalView = {
  group_id: string;
  /** Send back on approve; a mismatch is 409 content_changed. */
  content_version: string;
  /** The video every row posts. Null when the rows do not share one upload. */
  upload: ApprovalUpload | null;
  rows: ApprovalRowView[];
  /** `app`: key_name is the name of a connected AI app, not of an API key. */
  created_by: { source: "api" | "mcp" | "web"; key_name: string | null; app: boolean };
};

/** The stored video file a row posts, as far as content_version is concerned. */
export type ContentVideo = { file_path: string | null; file_size: number | null; render_status: string | null; render_job_id: string | null };

/** The fields content_version covers. `settings` = the row's `<platform>_settings`; `video` = its upload's file (null when missing). */
export type ContentRow = {
  id: string;
  upload_id: string | null;
  provider: string;
  title: string | null;
  description: string | null;
  privacy_status: string | null;
  scheduled_for: string | null;
  pending_since: string | null;
  settings: unknown;
  thumbnail_path?: string | null;
  video?: ContentVideo | null;
};

/**
 * A hash of everything the approver saw, for the rows of one approval: the text, settings, time,
 * cover and the video file (path, size, render state). Row order and settings key order do not
 * matter. pending_since goes in as the stored string, so any API edit (which moves it) changes the
 * version too.
 */
export function contentVersion(rows: ContentRow[]): string {
  const canonical = [...rows]
    .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
    .map((r) => [
      r.id,
      r.upload_id ?? null,
      r.provider,
      r.title ?? "",
      r.description ?? "",
      r.privacy_status ?? null,
      stableStringify(r.settings ?? {}),
      r.scheduled_for ? new Date(r.scheduled_for).toISOString() : null,
      r.pending_since ?? null,
      r.thumbnail_path ?? null,
      r.video ? [r.video.file_path ?? null, r.video.file_size ?? null, r.video.render_status ?? null, r.video.render_job_id ?? null] : null,
    ]);
  return createHash("sha256").update(JSON.stringify(canonical)).digest("hex").slice(0, 32);
}

/** A signed preview or cover URL is for the signed-in approver only and lives this long. Never logged. */
const PREVIEW_URL_SECONDS = 900;
/** A signed URL used only to read a few ranges of the video on the server (TikTok's length check). */
const PROBE_URL_SECONDS = 60;
const DAY_MS = 86_400_000;

type ApprovalAction = "view" | "edit" | "approve" | "reject";
type ApprovalRow = PostRow & { created_by_key_id?: string | null; thumbnail_path?: string | null };
type ApproverAccount = { id: string; provider: Platform; user_id: string; team_id: string; profile_name: string | null; label: string | null };
type UploadInfo = {
  id: string;
  bucket: string | null;
  file_path: string | null;
  file_size: number | null;
  storage_deleted: boolean;
  render_status: string | null;
  render_job_id: string | null;
  duration_seconds: number | null;
  width: number | null;
  height: number | null;
};
type Approvable = { rows: ApprovalRow[]; accounts: Map<string, ApproverAccount>; uploads: Map<string, UploadInfo> };

const APPROVAL_COLUMNS = `${POST_COLUMNS}, created_by_key_id, created_by_client_id, thumbnail_path`;
const UPLOAD_INFO_COLUMNS = "id, bucket, file_path, file_size, storage_deleted, render_status, render_job_id, duration_seconds, width, height";
const isPlatform = (p: string): p is Platform => (PLATFORMS as readonly string[]).includes(p);
const bucketOf = (u: UploadInfo | undefined) => u?.bucket || getUploadsBucket();

/** True when this user's denied attempt may be written to the audit log (at most 10 an hour; never when the limiter is down). */
async function mayAuditDenial(web: WebActor): Promise<boolean> {
  try {
    const r = await rateLimit(`web:${web.userId}`, "denied_audit");
    return r.allowed && !r.unchecked;
  } catch {
    return false;
  }
}

/**
 * group_not_found, audit-logged as a denied approval (the same entry whatever the reason, so nothing
 * is revealed; capped per user by the denied_audit bucket). The answer is the same either way.
 */
async function groupNotFound(web: WebActor, groupId: string, action: ApprovalAction) {
  if (await mayAuditDenial(web)) {
    const target = isUuid(groupId) ? { type: "post_group" as const, id: groupId } : null;
    await audit(auditEntryFor(web, "approval_denied", "denied", target, `${action}: nothing waiting for this user's approval`));
  }
  return groupNotFoundError(groupId);
}

/** Still inside its approval window: pending_since set and at most PENDING_APPROVAL_DAYS old (the nightly expiry may not have run yet). */
function withinApprovalWindow(row: ApprovalRow, nowMs: number): boolean {
  const since = row.pending_since ? Date.parse(row.pending_since) : NaN;
  return !Number.isNaN(since) && nowMs - since <= PENDING_APPROVAL_DAYS * DAY_MS;
}

/** The rows' uploads (the team's own), numeric columns read as numbers. */
async function loadUploads(teamId: string, rows: ApprovalRow[]): Promise<Map<string, UploadInfo>> {
  const ids = [...new Set(rows.map((r) => r.upload_id).filter((x): x is string => !!x))];
  const out = new Map<string, UploadInfo>();
  if (ids.length === 0) return out;
  const { data, error } = await supabaseAdmin.from("uploads").select(UPLOAD_INFO_COLUMNS).eq("team_id", teamId).in("id", ids);
  if (error) throw new Error(`approval upload lookup failed: ${error.code ?? ""}`.trim());
  for (const u of (data ?? []) as Array<Record<string, unknown>>) {
    out.set(String(u.id), {
      id: String(u.id),
      bucket: typeof u.bucket === "string" ? u.bucket : null,
      file_path: typeof u.file_path === "string" ? u.file_path : null,
      file_size: numOrNull(u.file_size),
      storage_deleted: u.storage_deleted === true,
      render_status: typeof u.render_status === "string" ? u.render_status : null,
      render_job_id: u.render_job_id == null ? null : String(u.render_job_id),
      duration_seconds: numOrNull(u.duration_seconds),
      width: numOrNull(u.width),
      height: numOrNull(u.height),
    });
  }
  return out;
}

/**
 * The group's rows this user may approve, oldest first: pending_approval for at most 7 days, in the
 * session's team, on a platform account in that team that this user connected; with their uploads.
 * None: group_not_found.
 */
async function loadApprovable(web: WebActor, groupId: string, action: ApprovalAction): Promise<Approvable> {
  if (!isUuid(groupId)) throw await groupNotFound(web, groupId, action);
  const { data, error } = await supabaseAdmin
    .from("scheduled_posts")
    .select(APPROVAL_COLUMNS)
    .eq("group_id", groupId)
    .eq("team_id", web.teamId)
    .eq("status", "pending_approval")
    .order("created_at", { ascending: true })
    .order("id", { ascending: true });
  if (error) throw new Error(`approval rows lookup failed: ${error.code ?? ""}`.trim());
  const now = Date.now();
  const pending = ((data ?? []) as ApprovalRow[]).filter((r) => withinApprovalWindow(r, now));

  const accountIds = [...new Set(pending.map((r) => r.platform_account_id).filter((x): x is string => !!x))];
  const accounts = new Map<string, ApproverAccount>();
  if (accountIds.length > 0) {
    const found = await supabaseAdmin
      .from("platform_accounts")
      .select("id, provider, user_id, team_id, profile_name, label")
      .eq("user_id", web.userId)
      .eq("team_id", web.teamId)
      .in("id", accountIds);
    if (found.error) throw new Error(`approval accounts lookup failed: ${found.error.code ?? ""}`.trim());
    for (const a of (found.data ?? []) as ApproverAccount[]) {
      if (a.user_id === web.userId && a.team_id === web.teamId && isPlatform(a.provider)) accounts.set(a.id, a);
    }
  }
  const rows = pending.filter((r) => {
    const account = r.platform_account_id ? accounts.get(r.platform_account_id) : undefined;
    return !!account && account.provider === r.provider;
  });
  if (rows.length === 0) throw await groupNotFound(web, groupId, action);
  return { rows, accounts, uploads: await loadUploads(web.teamId, rows) };
}

function contentRow(r: ApprovalRow, uploads: Map<string, UploadInfo>): ContentRow {
  const u = r.upload_id ? uploads.get(r.upload_id) : undefined;
  return {
    id: r.id,
    upload_id: r.upload_id ?? null,
    provider: r.provider,
    title: r.title ?? null,
    description: r.description ?? null,
    privacy_status: r.privacy_status ?? null,
    scheduled_for: r.scheduled_for ?? null,
    pending_since: r.pending_since ?? null,
    settings: rowSettings(r),
    thumbnail_path: r.thumbnail_path ?? null,
    video: u ? { file_path: u.file_path, file_size: u.file_size, render_status: u.render_status, render_job_id: u.render_job_id } : null,
  };
}
const versionOf = (a: Approvable) => versionOfRows(a.rows, a.uploads);

const versionOfRows = (rows: ApprovalRow[], uploads: Map<string, UploadInfo>) => contentVersion(rows.map((r) => contentRow(r, uploads)));

/**
 * The version of what is left after some of the approver's rows were approved or removed, from the
 * rows as they were read before: the page can go on with what it shows, and anything that changed
 * meanwhile still makes the next approval content_changed. Null when nothing is left.
 */
function versionOfRest(a: Approvable, gone: string[]): string | null {
  const rest = a.rows.filter((r) => !gone.includes(r.id));
  return rest.length > 0 ? versionOfRows(rest, a.uploads) : null;
}

/** The chosen rows (all of them when `postIds` is absent). An id outside them is a validation error. */
function chosenRows(rows: ApprovalRow[], postIds: string[] | undefined): ApprovalRow[] {
  if (!postIds) return rows;
  const stray = postIds.find((x) => !rows.some((r) => r.id === x));
  if (stray) throw validationError("post_ids", `${stray} is not a post waiting for your approval in this group; reload the page`);
  return rows.filter((r) => postIds.includes(r.id));
}

/** Posts on approval (time passed or none) or at its time. */
const postsWhenApproved = (row: ApprovalRow, nowMs: number): "now" | "at_time" => {
  const at = row.scheduled_for ? Date.parse(row.scheduled_for) : NaN;
  return Number.isNaN(at) || at <= nowMs ? "now" : "at_time";
};

/** A Pinterest board id already stored on the row (set through the API), if any. */
const storedBoardId = (row: ApprovalRow): string | null => {
  const b = row.provider === "pinterest" ? rowSettings(row)?.board_id : undefined;
  return typeof b === "string" || typeof b === "number" ? String(b) : null;
};

const YOUTUBE_PRIVACY = ["public", "unlisted", "private"] as const;

/**
 * The choices the API already made on the row, for the person to keep or change. A YouTube row's
 * privacy column is "private" by default, so it is a suggestion only when needs_choices does not say
 * that none was sent.
 */
function suggestedChoices(row: ApprovalRow, board: BoardCheck | null): SuggestedChoices {
  if (row.provider === "youtube") {
    const settings = rowSettings(row);
    const privacy = (row.needs_choices ?? []).includes("privacy_status") ? undefined : YOUTUBE_PRIVACY.find((p) => p === row.privacy_status);
    return {
      ...(privacy ? { privacy_status: privacy } : {}),
      ...(typeof settings?.made_for_kids === "boolean" ? { made_for_kids: settings.made_for_kids } : {}),
    };
  }
  // Only a board Pinterest still lists, so its name can be shown.
  const boardId = storedBoardId(row);
  return boardId && board?.status === "found" ? { board: { id: boardId, name: board.name } } : {};
}

/** Platforms whose post is one text: a stored title goes in front of the caption (composedText). */
const ONE_TEXT_PLATFORMS: readonly Platform[] = ["x", "bluesky", "instagram", "tiktok"];

/**
 * What the text editor starts from: the text as it will be composed, before any cut, so saving it
 * unchanged publishes the same. Null when the post has no text (an Instagram Story, or a row
 * without a video, which can't be approved anyway).
 */
function editableText(row: ApprovalRow): EditableText | null {
  const provider = row.provider as Platform;
  const settings = rowSettings(row);
  if (!row.upload_id || (provider === "instagram" && settings?.ig_type === "story")) return null;
  const composed = composedText({ provider, title: row.title ?? null, description: row.description ?? null, settings });
  if (ONE_TEXT_PLATFORMS.includes(provider)) return { title: null, caption: composed.caption };
  if (provider === "youtube") return { title: row.title ?? "", caption: row.description ?? "" };
  if (provider !== "linkedin") return { title: composed.title ?? "", caption: composed.caption };
  // LinkedIn's post is the title, a blank line and the description; a caption alone is stored as the title.
  const own = (key: string) => (typeof settings?.[key] === "string" ? (settings[key] as string) : null);
  const title = own("title_override") || publishableTitle(row.title);
  const description = own("description_override") ?? row.description ?? "";
  return description ? { title, caption: description } : { title: "", caption: title };
}

/** Whether the row carries the platform's AI label; null where our publisher has none. */
function aiLabel(row: ApprovalRow): boolean | null {
  const key = AI_LABEL_KEYS[row.provider as Platform];
  return key ? rowSettings(row)?.[key] === true : null;
}

type RowExtra = { suggested: SuggestedChoices; cover_url: string | null; cover_unavailable: boolean };

/** The parts of a row's view that the person can change on the page. */
function rowContentView(row: ApprovalRow) {
  const provider = row.provider as Platform;
  const settings = rowSettings(row);
  return {
    title: row.title ?? null,
    caption: row.description ?? "",
    published_text: publishedText({ provider, title: row.title ?? null, description: row.description ?? null, settings }),
    edit_text: editableText(row),
    ai_generated: aiLabel(row),
    settings: settings ? { ...settings } : {},
  };
}

function rowView(row: ApprovalRow, account: ApproverAccount, nowMs: number, extra: RowExtra): ApprovalRowView {
  const provider = row.provider as Platform;
  return {
    post_id: row.id,
    platform: provider,
    account: { id: account.id, display_name: accountDisplayName(account), profile_name: account.profile_name ?? null },
    upload_id: row.upload_id ?? null,
    ...rowContentView(row),
    unavailable_reason: publishModeFor(provider, account.team_id) === "off" ? platformOffReason(provider) : null,
    scheduled_for: row.scheduled_for && !Number.isNaN(Date.parse(row.scheduled_for)) ? new Date(row.scheduled_for).toISOString() : (row.scheduled_for ?? null),
    posts_when_approved: postsWhenApproved(row, nowMs),
    privacy_status: null,
    needs: approvalChoices(provider),
    ...extra,
  };
}

/** A short-lived signed URL for a stored object, or null. Never logged. */
async function signedUrl(bucket: string, path: string, seconds: number): Promise<string | null> {
  const signed = await supabaseAdmin.storage.from(bucket).createSignedUrl(path, seconds);
  return signed.error ? null : (signed.data?.signedUrl ?? null);
}

/** The shared video with a short-lived signed URL for the approver's own preview, or why there is none. */
async function uploadPreview(rows: ApprovalRow[], uploads: Map<string, UploadInfo>): Promise<ApprovalUpload | null> {
  const ids = [...new Set(rows.map((r) => r.upload_id ?? null))];
  const uploadId = ids.length === 1 ? ids[0] : null;
  if (!uploadId) return null;
  const u = uploads.get(uploadId);
  const none = (reason: NonNullable<ApprovalUpload["preview_unavailable"]>): ApprovalUpload => ({
    id: uploadId, preview_url: null, preview_unavailable: reason,
    duration_seconds: u?.duration_seconds ?? null, width: u?.width ?? null, height: u?.height ?? null,
  });
  if (!u || !u.file_path) return none("missing");
  if (u.storage_deleted) return none("deleted");
  if (u.render_status === "rendering") return none("rendering");
  if (u.render_status) return none("missing"); // a render that failed: there is no finished video
  const previewUrl = await signedUrl(bucketOf(u), u.file_path, PREVIEW_URL_SECONDS);
  if (!previewUrl) return none("missing");
  return { id: u.id, preview_url: previewUrl, preview_unavailable: null, duration_seconds: u.duration_seconds, width: u.width, height: u.height };
}

/**
 * The row's cover image, signed for a short time, only when its path is in the team's (or its
 * creator's) own storage. `unavailable`: the row has a cover that can't be shown (foreign path or
 * signing failed), so it can't be approved.
 */
async function cover(web: WebActor, row: ApprovalRow, uploads: Map<string, UploadInfo>): Promise<{ url: string | null; unavailable: boolean }> {
  const path = row.thumbnail_path;
  if (!path) return { url: null, unavailable: false };
  if (!isOwnStoragePath(path, { teamId: web.teamId, userId: row.user_id ?? "" })) return { url: null, unavailable: true };
  const url = await signedUrl(bucketOf(row.upload_id ? uploads.get(row.upload_id) : undefined), path, PREVIEW_URL_SECONDS);
  return { url, unavailable: url === null };
}

/** How long the view waits for Pinterest (a board name only) and the approval (a board check). */
const VIEW_BOARD_TIMEOUT_MS = 4_000;
const APPROVE_BOARD_TIMEOUT_MS = 8_000;
type BoardCheck = { status: "found"; name: string } | { status: "absent" } | { status: "failed" };

/** Whether `boardId` is one of the account's Pinterest boards (paged, time-bounded). Never throws. */
async function lookupBoard(web: WebActor, accountId: string, boardId: string, timeoutMs: number): Promise<BoardCheck> {
  try {
    const r = await findPinterestBoard({ teamId: web.teamId, accountId, userId: web.userId }, boardId, { timeoutMs });
    if (!r.ok) return { status: "failed" };
    return r.board ? { status: "found", name: r.board.name } : { status: "absent" };
  } catch {
    return { status: "failed" };
  }
}

/** Who prepared the group: its source and the name of the key that made it (if any). */
async function createdBy(teamId: string, rows: ApprovalRow[]): Promise<ApprovalView["created_by"]> {
  const source = rows[0].source === "api" || rows[0].source === "mcp" ? rows[0].source : "web";
  const keyId = rows.map((r) => r.created_by_key_id).find((k): k is string => !!k);
  if (!keyId) {
    // Made by a connected AI app: its name.
    const clientId = rows.map((r) => (r as { created_by_client_id?: string | null }).created_by_client_id).find((c): c is string => !!c);
    return { source, key_name: clientId ? ((await appNames([clientId])).get(clientId) ?? null) : null, app: !!clientId };
  }
  const { data, error } = await supabaseAdmin.from("api_keys").select("id, name").eq("id", keyId).eq("team_id", teamId).maybeSingle<{ id: string; name: string }>();
  if (error) throw new Error(`approval key lookup failed: ${error.code ?? ""}`.trim());
  return { source, key_name: data?.name ?? null, app: false };
}

/** The approval page's data: the approver's pending rows exactly as they will be sent, and the content_version to approve. */
export async function getApprovalView(web: WebActor, groupId: string): Promise<ApprovalView> {
  const approvable = await loadApprovable(web, groupId, "view");
  const { rows, accounts, uploads } = approvable;
  const now = Date.now();
  const extras = await Promise.all(rows.map(async (r): Promise<RowExtra> => {
    const boardId = storedBoardId(r);
    const board: BoardCheck | null = boardId ? await lookupBoard(web, r.platform_account_id!, boardId, VIEW_BOARD_TIMEOUT_MS) : null;
    const c = await cover(web, r, uploads);
    return { suggested: suggestedChoices(r, board), cover_url: c.url, cover_unavailable: c.unavailable };
  }));
  const [upload, by] = await Promise.all([uploadPreview(rows, uploads), createdBy(web.teamId, rows)]);
  return {
    group_id: groupId,
    content_version: versionOf(approvable),
    upload,
    rows: rows.map((r, i) => rowView(r, accounts.get(r.platform_account_id!)!, now, extras[i])),
    created_by: by,
  };
}

// ---- Edit ----

export type EditResult = ReturnType<typeof rowContentView> & {
  post_id: string;
  /** Send this one back on approve: it covers this change and nothing else since the page's own version. */
  content_version: string;
};

/** The columns that make the row publish exactly `text`: per-platform text set on the website gives way to it. */
function textValues(row: ApprovalRow, account: ApproverAccount, input: { title?: string; caption?: string }): Record<string, unknown> {
  const provider = account.provider;
  const current = editableText(row);
  if (!current) throw validationError(input.caption !== undefined ? "caption" : "title", `${label(account)}: this post has no text to change`);
  if (current.title === null && input.title !== undefined) {
    throw validationError("title", `${label(account)}: ${PLATFORM_LABELS[provider]} has no separate title; put it in the caption`);
  }
  const text = rowText(provider, input.title ?? current.title ?? "", input.caption ?? current.caption, null);
  if (provider === "youtube") {
    const [bracket] = youtubeBracketErrors(text, null);
    if (bracket) throw bracket;
  }
  const values: Record<string, unknown> = { ...text };
  let settings = rowSettings(row);
  if (settings && ("title_override" in settings || "description_override" in settings)) {
    const { title_override: _title, description_override: _description, ...rest } = settings;
    settings = rest;
    values[PLATFORM_SETTINGS_COLUMNS[provider]] = rest;
  }
  const tooLong = captionTooLongError(provider, account.id, composedText({ provider, ...text, settings }), settings);
  if (tooLong) throw tooLong;
  return values;
}

/**
 * The person's own change to one of their pending posts, made on the approval page: its text (with
 * the API's limits) and its AI-generated label. Same visibility as the view. The page's
 * content_version must still hold, and the write is conditional on the row being as it was read.
 * Every change moves pending_since, so an approval prepared before it can never go through; the
 * page goes on with the content_version returned here. Never reachable with an API key.
 */
export async function editPendingPost(web: WebActor, groupId: string, postId: string, input: EditPendingPostInput): Promise<EditResult> {
  const body = parseValue(EditPendingPostBody, input);
  const approvable = await loadApprovable(web, groupId, "edit");
  const row = approvable.rows.find((r) => r.id === postId);
  if (!row) throw await groupNotFound(web, groupId, "edit");
  if (body.content_version !== versionOf(approvable)) throw apiError("content_changed");
  const account = approvable.accounts.get(row.platform_account_id!)!;
  const answer = (r: ApprovalRow): EditResult => ({
    post_id: r.id,
    ...rowContentView(r),
    content_version: versionOfRows(approvable.rows.map((x) => (x.id === r.id ? r : x)), approvable.uploads),
  });

  const values: Record<string, unknown> = {};
  const changed: string[] = [];
  if (body.title !== undefined || body.caption !== undefined) {
    const current = editableText(row);
    if (!current || (body.title ?? current.title) !== current.title || (body.caption ?? current.caption) !== current.caption) {
      Object.assign(values, textValues(row, account, body));
      changed.push("text");
    }
  }
  if (body.ai_generated !== undefined) {
    const key = AI_LABEL_KEYS[account.provider];
    if (!key) throw validationError("ai_generated", `${PLATFORM_LABELS[account.provider]} has no AI-generated label`);
    if (body.ai_generated !== aiLabel(row)) {
      const column = PLATFORM_SETTINGS_COLUMNS[account.provider];
      const { [key]: _label, ...rest } = (values[column] as Settings | undefined) ?? rowSettings(row) ?? {};
      values[column] = body.ai_generated ? { ...rest, [key]: true } : rest;
      changed.push("AI label");
    }
  }
  if (changed.length === 0) return answer(row);

  values.pending_since = new Date(Math.max(Date.now(), Date.parse(row.pending_since!) + 1)).toISOString();
  let q = supabaseAdmin
    .from("scheduled_posts")
    .update(values)
    .eq("id", row.id)
    .eq("team_id", web.teamId)
    .eq("platform_account_id", account.id)
    .eq("status", "pending_approval")
    .eq("pending_since", row.pending_since!);
  q = row.title == null ? q.is("title", null) : q.eq("title", row.title);
  q = row.description == null ? q.is("description", null) : q.eq("description", row.description);
  const { data, error } = await q.select(APPROVAL_COLUMNS);
  if (error) throw new Error(`approval edit failed: ${error.code ?? ""}`.trim());
  const updated = ((data ?? []) as unknown as ApprovalRow[])[0];
  if (!updated) throw apiError("content_changed");
  await audit(auditEntryFor(web, "post_updated", "ok", { type: "post", id: row.id }, `${changed.join(", ")}; on the approval page`));
  return answer(updated);
}

// ---- Reject ----

/** remaining_content_version: the version of the posts still waiting (null = none), to go on with. */
export type RejectResult = { group_id: string; deleted: string[]; remaining_content_version: string | null };

/**
 * Deletes the approver's pending rows of the group, or only `post_ids` (conditional on each still
 * being pending on the same account), leaving the upload. nothing_pending when none was still
 * pending at the delete.
 */
export async function rejectGroup(web: WebActor, groupId: string, input: RejectInput = {}): Promise<RejectResult> {
  const body = parseValue(RejectBody, input);
  const approvable = await loadApprovable(web, groupId, "reject");
  const { accounts } = approvable;
  const rows = chosenRows(approvable.rows, body.post_ids);
  const { data, error } = await supabaseAdmin
    .from("scheduled_posts")
    .delete()
    .in("id", rows.map((r) => r.id))
    .eq("group_id", groupId)
    .eq("team_id", web.teamId)
    .eq("status", "pending_approval")
    .in("platform_account_id", [...accounts.keys()])
    .select("id");
  if (error) throw new Error(`approval reject failed: ${error.code ?? ""}`.trim());
  const gone = new Set(((data ?? []) as Array<{ id: string }>).map((x) => x.id));
  const deleted = rows.map((r) => r.id).filter((id) => gone.has(id));
  if (deleted.length === 0) throw apiError("nothing_pending");
  const n = deleted.length;
  await audit(auditEntryFor(web, "group_rejected", "ok", { type: "post_group", id: groupId }, `${n} post${n === 1 ? "" : "s"} deleted`));
  return { group_id: groupId, deleted, remaining_content_version: versionOfRest(approvable, rows.map((r) => r.id)) };
}

// ---- Approve ----

export type ApproveResult = {
  group_id: string;
  approved: string[];
  scheduled_for: Record<string, string>;
  /** The version of the posts still waiting for this person (null = none), to go on with. */
  remaining_content_version: string | null;
};

/**
 * Only for an approval in a chat (services/chatApprovals.ts). `by`: the signed-in app it came through,
 * for the activity log. `holdMs`: nothing goes out sooner than this after the approval, so it can still be stopped.
 */
export type ApproveOptions = { by?: Actor; holdMs?: number };

type RowChoice = NonNullable<ApproveInput["choices"]>[string];
type TikTokChoice = NonNullable<RowChoice["tiktok"]>;
type Settings = Record<string, unknown>;

/** The approver's words for each open choice (choices_missing). */
const NEED_WORDS: Record<string, string> = {
  tiktok: "privacy, comments, duet, stitch, disclosure and consent",
  privacy_status: "privacy",
  made_for_kids: "made for kids",
  board_id: "board",
};
const wordList = (xs: string[]) => (xs.length <= 1 ? xs.join("") : `${xs.slice(0, -1).join(", ")} and ${xs[xs.length - 1]}`);
const label = (account: ApproverAccount) => `${PLATFORM_LABELS[account.provider]} (${accountDisplayName(account)})`;

/** choices_missing for a choice the row's platform asks for and the person did not make; validation_failed for another platform's. */
function checkChoices(row: ApprovalRow, account: ApproverAccount, c: RowChoice | undefined): void {
  const needs = approvalChoices(account.provider);
  const made: Record<string, boolean> = {
    tiktok: !!c?.tiktok,
    privacy_status: c?.youtube?.privacy_status !== undefined,
    made_for_kids: c?.youtube?.made_for_kids !== undefined,
    board_id: !!c?.pinterest,
  };
  const missing = needs.filter((n) => made[n] === false);
  if (missing.length > 0) {
    throw apiError("choices_missing", {
      platform: PLATFORM_LABELS[account.provider],
      account: accountDisplayName(account),
      fields: wordList(missing.map((n) => NEED_WORDS[n] ?? n)),
      post_id: row.id,
      missing,
    });
  }
  const others = (["tiktok", "youtube", "pinterest"] as const).find((p) => c?.[p] && p !== account.provider);
  if (others) throw validationError(`choices.${row.id}.${others}`, `${label(account)} takes no ${PLATFORM_LABELS[others]} choices; reload the page`);
}

/**
 * The video's length for TikTok's max-duration rule. When the upload has none stored (website
 * uploads), probes the MP4 header through a short-lived signed URL (bounded: a few verified range
 * reads and a timeout) and stores what it finds. Null when it is still unknown: the approval then
 * goes ahead (the page also checks the length its preview measured).
 */
async function videoDuration(teamId: string, u: UploadInfo | undefined): Promise<number | null> {
  if (!u) return null;
  if (u.duration_seconds !== null) return u.duration_seconds;
  if (!u.file_path || u.file_size === null || u.storage_deleted) return null;
  try {
    const url = await signedUrl(bucketOf(u), u.file_path, PROBE_URL_SECONDS);
    if (!url) return null;
    const probe = await probeMp4(u.file_size, rangeReader(url));
    if (probe.duration_seconds === null) return null;
    u.duration_seconds = probe.duration_seconds;
    const values: Record<string, unknown> = { duration_seconds: probe.duration_seconds };
    if (u.width === null && probe.width !== null) values.width = Math.round(probe.width);
    if (u.height === null && probe.height !== null) values.height = Math.round(probe.height);
    const { error } = await supabaseAdmin.from("uploads").update(values).eq("id", u.id).eq("team_id", teamId).is("duration_seconds", null);
    if (error) console.error("[api] probed duration not stored", error.code ?? "");
    return probe.duration_seconds;
  } catch {
    return null;
  }
}

/**
 * The TikTok settings to store for a row, after checking the person's choices on the server with
 * the composer's own rules (tiktokValidationError, the branded-content rule) against creator info
 * fetched now for that account, the account's privacy options and the video's length.
 */
async function tiktokChoiceSettings(web: WebActor, row: ApprovalRow, account: ApproverAccount, c: TikTokChoice, duration: number | null): Promise<Settings> {
  let info: TtCreatorInfo | null = null;
  let creatorError: string | null = null;
  try {
    const result = await fetchTikTokCreatorInfo({ teamId: web.teamId, accountId: account.id, userId: web.userId });
    if (result.ok) info = result.info;
    else creatorError = result.error;
  } catch {
    creatorError = "Clip Dash couldn't load this TikTok account's settings from TikTok. Try again in a minute; if it keeps failing, reconnect the account in Settings.";
  }
  const choices: TikTokChoices = {
    privacyLevel: c.privacy_level,
    allowComments: c.allow_comments,
    allowDuet: c.allow_duet,
    allowStitch: c.allow_stitch,
    commercialToggle: c.commercial,
    brandOrganic: c.brand_organic,
    brandContent: c.brand_content,
    consentChecked: c.music_consent,
    contentRightsChecked: c.rights_consent,
  };
  const name = accountDisplayName(account);
  const aggregate = info ? aggregateCreatorInfo([account.id], { [account.id]: info }, () => name) : null;
  let problem = tiktokValidationError({ creatorError, aggregate, choices, videoDuration: duration });
  if (!problem && withBrandedContentRule(choices) !== choices) problem = "Branded content can't be private. Choose who can see this post again.";
  if (!problem && aggregate && !aggregate.privacyOptions.includes(c.privacy_level)) {
    problem = `This account can't post with that privacy level. Choose one of: ${aggregate.privacyOptions.join(", ")}.`;
  }
  if (problem) throw validationError(`choices.${row.id}.tiktok`, `${label(account)}: ${problem}`);
  return {
    ...tiktokSettingsForAccount(choices, info),
    brand_organic_toggle: c.commercial && c.brand_organic,
    brand_content_toggle: c.commercial && c.brand_content,
  };
}

const boardCheckFailed = (account: ApproverAccount, path: string) => validationError(path, `${label(account)}: We couldn't check that board right now. Try again.`);

/** A board chosen on the page must be one of the account's boards, as Pinterest lists them now. */
async function checkChosenBoard(web: WebActor, account: ApproverAccount, boardId: string, path: string): Promise<void> {
  const check = await lookupBoard(web, account.id, boardId, APPROVE_BOARD_TIMEOUT_MS);
  if (check.status === "failed") throw boardCheckFailed(account, path);
  if (check.status === "absent") throw validationError(path, `this board is not one of ${label(account)}'s boards; choose one from the list`);
}

/** X's rules: one X account per group; the video not already on another X account (without revealing that post). */
async function checkXRules(web: WebActor, rows: ApprovalRow[], accounts: Map<string, ApproverAccount>): Promise<void> {
  const xRows = rows.filter((r) => r.provider === "x");
  if (xRows.length > 1) throw validationError(xRows[1].id, ONE_ACCOUNT_PER_POST.x);
  for (const row of xRows) {
    if (!row.upload_id) continue;
    try {
      await checkXAcrossAccounts(web.teamId, row.upload_id, accounts.get(row.platform_account_id!)!);
    } catch (e) {
      if (!isApiError(e) || e.code !== "x_duplicate_across_accounts") throw e;
      throw validationError(
        row.id,
        "this video already has a post on another X account in this workspace, and X doesn't allow the same post on more than one account, so this X post can't be approved. Reject it, or cancel the other X post first",
      );
    }
  }
}

/** Each row's video must still be postable (usableUpload's own errors); a missing upload is upload_deleted. */
async function checkVideos(teamId: string, rows: ApprovalRow[]): Promise<void> {
  for (const uploadId of new Set(rows.map((r) => r.upload_id ?? null))) {
    if (!uploadId) throw apiError("upload_deleted", { upload_id: null });
    try {
      await usableUpload(teamId, uploadId);
    } catch (e) {
      if (isApiError(e) && e.code === "upload_not_found") throw apiError("upload_deleted", { upload_id: uploadId });
      throw e;
    }
  }
}

/**
 * Approves the approver's pending rows of the group, or only `post_ids`: all of those or none, and
 * the others stay pending. In order: the rows (same visibility as the view); content_version of
 * every row the page showed (text, settings, time, cover, video file); then, for the chosen rows,
 * each video still usable; per row, the platform not off, nothing that would fail, a cover that can
 * be shown, every choice of its platform made and no other; TikTok choices against creator info and
 * the video's length, the chosen board against the account; duplicates and X's rules; caps at the
 * time each post will go out (a passed time becomes now; the rows count against each other, not
 * themselves); YouTube's daily limits. Then one api_approve_rows call, conditional on each row still being pending on the same
 * account with the exact pending_since read here: false (something changed) is content_changed and
 * nothing is approved.
 */
export async function approveGroup(web: WebActor, groupId: string, input: ApproveInput, opts: ApproveOptions = {}): Promise<ApproveResult> {
  const body = parseValue(ApproveBody, input);
  const approvable = await loadApprovable(web, groupId, "approve");
  const { accounts, uploads } = approvable;
  if (body.content_version !== versionOf(approvable)) throw apiError("content_changed");
  const rows = chosenRows(approvable.rows, body.post_ids);
  const choices = body.choices ?? {};
  const ids = rows.map((r) => r.id);
  const stray = Object.keys(choices).find((k) => !ids.includes(k));
  if (stray) throw validationError(`choices.${stray}`, "this is not one of the posts being approved; reload the page");
  const accountOf = (row: ApprovalRow) => accounts.get(row.platform_account_id!)!;
  await checkVideos(web.teamId, rows);

  for (const row of rows) {
    const account = accountOf(row);
    if (publishModeFor(account.provider, web.teamId) === "off") {
      throw platformDisabled(account);
    }
    const text = publishedText({ provider: account.provider, title: row.title ?? null, description: row.description ?? null, settings: rowSettings(row) });
    if (text.will_fail) throw validationError(row.id, `${label(account)}: ${text.will_fail}`);
    if ((await cover(web, row, uploads)).unavailable) {
      throw validationError(row.id, `${label(account)}: this post's cover image can't be shown here, so it can't be approved. Reject it and create it again`);
    }
    checkChoices(row, account, choices[row.id]);
  }

  // Each row's write: its account, its exact pending_since, the time it goes out, and the choices merged into its stored settings.
  const now = Date.now();
  const soonest = now + (opts.holdMs ?? 0);
  const writes: Array<Record<string, unknown>> = [];
  const goesOutAt: Date[] = [];
  for (const row of rows) {
    const account = accountOf(row);
    const c = choices[row.id];
    const stored = rowSettings(row) ?? {};
    const scheduledMs = row.scheduled_for ? Date.parse(row.scheduled_for) : NaN;
    const passed = Number.isNaN(scheduledMs) || scheduledMs <= soonest;
    goesOutAt.push(new Date(passed ? soonest : scheduledMs));
    const write: Record<string, unknown> = {
      id: row.id,
      platform_account_id: account.id,
      pending_since: row.pending_since ?? null,
      ...(passed ? { scheduled_for: new Date(soonest).toISOString() } : {}),
    };
    if (c?.tiktok) {
      const duration = await videoDuration(web.teamId, row.upload_id ? uploads.get(row.upload_id) : undefined);
      const tiktokSettings = await tiktokChoiceSettings(web, row, account, c.tiktok, duration);
      Object.assign(write, { privacy_status: c.tiktok.privacy_level, tiktok_settings: { ...stored, ...tiktokSettings } });
    }
    if (c?.youtube) {
      if (c.youtube.privacy_status !== undefined) write.privacy_status = c.youtube.privacy_status;
      if (c.youtube.made_for_kids !== undefined) write.youtube_settings = { ...stored, made_for_kids: c.youtube.made_for_kids };
    }
    if (c?.pinterest) {
      await checkChosenBoard(web, account, c.pinterest.board_id, `choices.${row.id}.pinterest.board_id`);
      // A section belongs to the board it was sent with.
      const { board_section_id, ...rest } = stored;
      const sameBoard = storedBoardId(row) === c.pinterest.board_id;
      write.pinterest_settings = { ...rest, board_id: c.pinterest.board_id, ...(sameBoard && board_section_id !== undefined ? { board_section_id } : {}) };
    }
    writes.push(write);
  }

  // The group's other rows were made in the same request, so they are not duplicates either.
  const groupIds = approvable.rows.map((r) => r.id);
  for (const row of rows) {
    if (row.upload_id) await checkDuplicate(web.teamId, row.upload_id, accountOf(row), groupIds, row.created_at ?? null);
  }
  await checkXRules(web, rows, accounts);
  for (let i = 0; i < rows.length; i++) {
    const together = goesOutAt.filter((_, j) => j !== i && rows[j].platform_account_id === rows[i].platform_account_id);
    await checkAccountCap(accountOf(rows[i]), goesOutAt[i], ids, together);
  }
  const youtubeTimes = goesOutAt.filter((_, i) => rows[i].provider === "youtube" && (rows[i].source === "api" || rows[i].source === "mcp"));
  await checkYouTubeLimits(web.teamId, youtubeTimes, { drafts: false, excludePostIds: ids });

  const { data, error } = await supabaseAdmin.rpc("api_approve_rows", { p_team_id: web.teamId, p_approved_by: web.userId, p_rows: writes });
  if (error) throw new Error(`approval write failed: ${error.code ?? ""}`.trim());
  if (data !== true) throw apiError("content_changed");

  const n = rows.length;
  const moved = rows.filter((_, i) => writes[i].scheduled_for !== undefined).length;
  const detail = `${n} post${n === 1 ? "" : "s"} approved${opts.by ? " in the chat" : ""}${moved ? `, ${moved} to post ${opts.holdMs ? `in ${Math.round(opts.holdMs / 60_000)} minutes` : "now"}` : ""}`;
  await audit(auditEntryFor(opts.by ?? web, "group_approved", "ok", { type: "post_group", id: groupId }, detail));
  return {
    group_id: groupId,
    approved: ids,
    scheduled_for: Object.fromEntries(rows.map((r, i) => [r.id, goesOutAt[i].toISOString()])),
    remaining_content_version: versionOfRest(approvable, ids),
  };
}
