// The approval flow for posts prepared through the API: the "needs your approval" email, and the
// website's approval view, approve and reject (session routes under /api/approvals/<groupId>).
//
// Who: only the person who connected an account approves or rejects its posts. Every function
// here covers only the group's rows that are `pending_approval` AND on a platform account in the
// session's team connected by the session user. The group's other rows (scheduled, posted, a
// teammate's) are never shown, counted or touched, and a group with none of the approver's
// pending rows is group_not_found, the same as an unknown or foreign group id.
import { createHash } from "node:crypto";
import { z } from "zod";
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { ONE_ACCOUNT_PER_POST } from "@/lib/accountLimits";
import { sendApprovalNeededEmail } from "@/lib/email";
import { fetchPinterestBoards } from "@/lib/pinterestBoards";
import {
  aggregateCreatorInfo,
  tiktokSettingsForAccount,
  tiktokValidationError,
  withBrandedContentRule,
  type TikTokChoices,
  type TtCreatorInfo,
} from "@/lib/tiktokChoices";
import { fetchTikTokCreatorInfo } from "@/lib/tiktokCreatorInfo";
import { getUploadsBucket } from "@/lib/uploadsBucket";
import { apiError, isApiError } from "@/lib/apiV1/errors";
import { parseValue, validationError } from "@/lib/apiV1/parse";
import { publishModeFor } from "@/lib/apiV1/rollout";
import { stableStringify } from "@/lib/apiV1/stableJson";
import { approvalUrl } from "@/lib/apiV1/urls";
import { ApproveBody, PLATFORMS, PLATFORM_LABELS, accountDisplayName, type ApproveInput, type Platform } from "@/lib/apiV1/schemas";
import type { WebActor } from "@/lib/auth/actor";
import { audit, auditEntryFor } from "./audit";
import { checkAccountCap, checkProjectYouTubeGuard, rateLimit } from "./limits";
import { publishedText, type PublishedText } from "./postPreview";
import { POST_COLUMNS, checkXAcrossAccounts, rowNeedsChoices, rowSettings, type PostRow } from "./posts";

/** At most one approval email per post group in this window (then again if rows are still pending). */
const APPROVAL_EMAIL_INTERVAL_MS = 30 * 60_000;

type ClaimedRow = {
  id: string;
  provider: string;
  platform_account_id: string | null;
  scheduled_for: string | null;
  approval_email_sent_at: string;
};
type AccountName = { id: string; provider: string; label: string | null; profile_name: string | null };

/**
 * Undoes this call's claim: clears approval_email_sent_at on exactly the rows it stamped, and only
 * where the stamp is still the stored value the claim returned (passed through unchanged), so a
 * later run's claim is never undone. Never throws.
 */
async function releaseClaim(rows: ClaimedRow[]): Promise<void> {
  try {
    const byStamp = new Map<string, string[]>();
    for (const r of rows) byStamp.set(r.approval_email_sent_at, [...(byStamp.get(r.approval_email_sent_at) ?? []), r.id]);
    for (const [stamp, ids] of byStamp) {
      const { error } = await supabaseAdmin
        .from("scheduled_posts")
        .update({ approval_email_sent_at: null })
        .in("id", ids)
        .eq("approval_email_sent_at", stamp);
      if (error) throw new Error(error.code ?? "update failed");
    }
  } catch {
    console.error("[api] approval email claim could not be released");
  }
}

/** The approving user's address and names for the accounts in `rows` (their own accounts only). */
async function recipientAndNames(userId: string, rows: ClaimedRow[]): Promise<{ to: string; names: Map<string, string> }> {
  const { data: user, error: userError } = await supabaseAdmin.auth.admin.getUserById(userId);
  const to = user?.user?.email;
  if (userError || !to) throw new Error("no address for the user");
  const accountIds = [...new Set(rows.map((r) => r.platform_account_id).filter((x): x is string => !!x))];
  const names = new Map<string, string>();
  if (accountIds.length) {
    const accounts = await supabaseAdmin
      .from("platform_accounts")
      .select("id, provider, label, profile_name")
      .eq("user_id", userId)
      .in("id", accountIds);
    if (accounts.error) throw new Error(`account lookup failed: ${accounts.error.code ?? ""}`.trim());
    for (const a of (accounts.data ?? []) as AccountName[]) names.set(a.id, accountDisplayName(a));
  }
  return { to, names };
}

/**
 * Emails `userId` (the person who connected the accounts, the only one who can approve) that the
 * group's pending posts need approval. Skipped when they turned the email off. Claims the group by
 * stamping approval_email_sent_at on its pending rows not emailed in the last 30 minutes, looks up
 * the address and account names, then spends the per-user daily limit and sends. Any failure after
 * the claim (lookup, daily limit, a send the mailer did not accept) releases the claim. True only
 * when the mailer accepted the email. Never throws: a failure here must not fail the request that
 * created or edited the posts.
 */
export async function notifyApprovalNeeded(groupId: string, userId: string, keyName: string | null): Promise<boolean> {
  let claimed: ClaimedRow[] = [];
  try {
    const prefs = await supabaseAdmin
      .from("notification_preferences")
      .select("notify_approval_needed")
      .eq("user_id", userId)
      .maybeSingle<{ notify_approval_needed: boolean | null }>();
    if (prefs.error) throw new Error(`notification preferences lookup failed: ${prefs.error.code ?? ""}`.trim());
    if (prefs.data?.notify_approval_needed === false) return false;

    const now = Date.now();
    const cutoff = new Date(now - APPROVAL_EMAIL_INTERVAL_MS).toISOString();
    const claim = await supabaseAdmin
      .from("scheduled_posts")
      .update({ approval_email_sent_at: new Date(now).toISOString() })
      .eq("group_id", groupId)
      .eq("user_id", userId)
      .eq("status", "pending_approval")
      .or(`approval_email_sent_at.is.null,approval_email_sent_at.lt.${cutoff}`)
      .select("id, provider, platform_account_id, scheduled_for, approval_email_sent_at");
    if (claim.error) throw new Error(`approval email claim failed: ${claim.error.code ?? ""}`.trim());
    claimed = (claim.data ?? []) as ClaimedRow[];
    if (claimed.length === 0) return false;

    const { to, names } = await recipientAndNames(userId, claimed);
    if (!(await rateLimit(`user:${userId}`, "approval_email")).allowed) throw new Error("daily approval email limit reached");

    const sent = await sendApprovalNeededEmail(to, {
      count: claimed.length,
      platforms: [...new Set(claimed.map((r) => r.provider))],
      targets: claimed.map((r) => ({
        platform: r.provider,
        account: (r.platform_account_id && names.get(r.platform_account_id)) || accountDisplayName({ provider: r.provider, label: null, profile_name: null }),
        scheduledFor: r.scheduled_for,
      })),
      approvalUrl: approvalUrl(groupId),
      keyName,
    });
    if (!sent) throw new Error("the mailer did not accept the email");
    return true;
  } catch (err) {
    console.error("[api] approval email not sent:", err instanceof Error ? err.message : "unknown error");
    if (claimed.length) await releaseClaim(claimed);
    return false;
  }
}

// ---- What the approver sees ----

/** One pending row as it will be published. */
export type ApprovalRowView = {
  post_id: string;
  platform: Platform;
  account: { id: string; display_name: string };
  upload_id: string | null;
  /** The stored title and caption columns. */
  title: string | null;
  caption: string;
  /** Exactly what the platform will receive (after the worker's composition and the uploader's cuts). */
  published_text: PublishedText;
  scheduled_for: string | null;
  /** "now" when the time has passed (or there is none): approving posts it on the next worker run. */
  posts_when_approved: "now" | "at_time";
  /** Null while the approver still has to choose it (TikTok always; YouTube when `needs` says so). */
  privacy_status: string | null;
  /** The row's own platform settings (`<platform>_settings`) as stored. */
  settings: Record<string, unknown>;
  /** What the approver must still choose: "tiktok", "privacy_status", "made_for_kids", "board_id". */
  needs: string[];
};
export type ApprovalUpload = { id: string; preview_url: string | null; duration_seconds: number | null; width: number | null; height: number | null };
export type ApprovalView = {
  group_id: string;
  /** Send back on approve; a mismatch is 409 content_changed. */
  content_version: string;
  /** The video every row posts. Null when the rows do not share one upload. */
  upload: ApprovalUpload | null;
  rows: ApprovalRowView[];
  created_by: { source: "api" | "mcp" | "web"; key_name: string | null };
};

/** The fields content_version covers. `settings` = the row's `<platform>_settings`. */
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
};

/**
 * A hash of everything the approver saw, for the rows of one approval. Row order and settings key
 * order do not matter. pending_since goes in as the stored string, so any API edit (which moves it)
 * changes the version too.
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
    ]);
  return createHash("sha256").update(JSON.stringify(canonical)).digest("hex").slice(0, 32);
}

/** A signed preview URL is for the signed-in approver only and lives this long. */
const PREVIEW_URL_SECONDS = 900;

type ApprovalRow = PostRow & { created_by_key_id?: string | null };
type ApproverAccount = { id: string; provider: Platform; user_id: string; team_id: string; profile_name: string | null; label: string | null };
type Approvable = { rows: ApprovalRow[]; accounts: Map<string, ApproverAccount> };

const APPROVAL_COLUMNS = `${POST_COLUMNS}, created_by_key_id`;
const isUuid = (v: string) => z.uuid().safeParse(v).success;
const isPlatform = (p: string): p is Platform => (PLATFORMS as readonly string[]).includes(p);

/** group_not_found, audit-logged as a denied approval (the same entry whatever the reason, so nothing is revealed). */
async function groupNotFound(web: WebActor, groupId: string, action: "view" | "approve" | "reject") {
  const target = isUuid(groupId) ? { type: "post_group" as const, id: groupId } : null;
  await audit(auditEntryFor(web, "approval_denied", "denied", target, `${action}: nothing waiting for this user's approval`));
  return apiError("group_not_found", { group_id: groupId });
}

/**
 * The group's rows this user may approve, oldest first: pending_approval, in the session's team, on a
 * platform account in that team that this user connected. None: group_not_found.
 */
async function loadApprovable(web: WebActor, groupId: string, action: "view" | "approve" | "reject"): Promise<Approvable> {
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
  const pending = (data ?? []) as ApprovalRow[];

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
  return { rows, accounts };
}

const contentRow = (r: ApprovalRow): ContentRow => ({
  id: r.id,
  upload_id: r.upload_id ?? null,
  provider: r.provider,
  title: r.title ?? null,
  description: r.description ?? null,
  privacy_status: r.privacy_status ?? null,
  scheduled_for: r.scheduled_for ?? null,
  pending_since: r.pending_since ?? null,
  settings: rowSettings(r),
});

/** What the approver must choose for a row: the stored needs plus anything the row lacks now (TikTok: always "tiktok"). */
function rowNeeds(row: ApprovalRow): string[] {
  const needs = Array.isArray(row.needs_choices) ? [...row.needs_choices] : [];
  for (const n of rowNeedsChoices(row)) if (!needs.includes(n)) needs.push(n);
  return needs;
}

/** Posts on approval (time passed or none) or at its time. */
const postsWhenApproved = (row: ApprovalRow, nowMs: number): "now" | "at_time" => {
  const at = row.scheduled_for ? Date.parse(row.scheduled_for) : NaN;
  return Number.isNaN(at) || at <= nowMs ? "now" : "at_time";
};

function rowView(row: ApprovalRow, account: ApproverAccount, nowMs: number): ApprovalRowView {
  const provider = row.provider as Platform;
  const settings = rowSettings(row);
  const needs = rowNeeds(row);
  const privacyChosenHere = provider === "tiktok" || needs.includes("privacy_status");
  return {
    post_id: row.id,
    platform: provider,
    account: { id: account.id, display_name: accountDisplayName(account) },
    upload_id: row.upload_id ?? null,
    title: row.title ?? null,
    caption: row.description ?? "",
    published_text: publishedText({ provider, title: row.title ?? null, description: row.description ?? null, settings }),
    scheduled_for: row.scheduled_for && !Number.isNaN(Date.parse(row.scheduled_for)) ? new Date(row.scheduled_for).toISOString() : (row.scheduled_for ?? null),
    posts_when_approved: postsWhenApproved(row, nowMs),
    privacy_status: privacyChosenHere ? null : (row.privacy_status ?? null),
    settings: settings ? { ...settings } : {},
    needs,
  };
}

/** The shared video with a short-lived signed URL for the approver's own preview (never logged). */
async function uploadPreview(teamId: string, rows: ApprovalRow[]): Promise<ApprovalUpload | null> {
  const ids = [...new Set(rows.map((r) => r.upload_id ?? null))];
  if (ids.length !== 1 || !ids[0]) return null;
  const { data, error } = await supabaseAdmin
    .from("uploads")
    .select("id, bucket, file_path, storage_deleted, duration_seconds, width, height")
    .eq("id", ids[0])
    .eq("team_id", teamId)
    .maybeSingle<{ id: string; bucket: string | null; file_path: string | null; storage_deleted: boolean | null;
      duration_seconds: number | null; width: number | null; height: number | null }>();
  if (error) throw new Error(`approval upload lookup failed: ${error.code ?? ""}`.trim());
  if (!data) return { id: ids[0], preview_url: null, duration_seconds: null, width: null, height: null };
  let previewUrl: string | null = null;
  if (!data.storage_deleted && data.file_path) {
    const signed = await supabaseAdmin.storage.from(data.bucket || getUploadsBucket()).createSignedUrl(data.file_path, PREVIEW_URL_SECONDS);
    previewUrl = signed.error ? null : (signed.data?.signedUrl ?? null);
  }
  return { id: data.id, preview_url: previewUrl, duration_seconds: data.duration_seconds ?? null, width: data.width ?? null, height: data.height ?? null };
}

/** Who prepared the group: its source and the name of the key that made it (if any). */
async function createdBy(teamId: string, rows: ApprovalRow[]): Promise<ApprovalView["created_by"]> {
  const source = rows[0].source === "api" || rows[0].source === "mcp" ? rows[0].source : "web";
  const keyId = rows.map((r) => r.created_by_key_id).find((k): k is string => !!k);
  if (!keyId) return { source, key_name: null };
  const { data, error } = await supabaseAdmin.from("api_keys").select("id, name").eq("id", keyId).eq("team_id", teamId).maybeSingle<{ id: string; name: string }>();
  if (error) throw new Error(`approval key lookup failed: ${error.code ?? ""}`.trim());
  return { source, key_name: data?.name ?? null };
}

/** The approval page's data: the approver's pending rows exactly as they will be sent, and the content_version to approve. */
export async function getApprovalView(web: WebActor, groupId: string): Promise<ApprovalView> {
  const { rows, accounts } = await loadApprovable(web, groupId, "view");
  const now = Date.now();
  const [upload, by] = await Promise.all([uploadPreview(web.teamId, rows), createdBy(web.teamId, rows)]);
  return {
    group_id: groupId,
    content_version: contentVersion(rows.map(contentRow)),
    upload,
    rows: rows.map((r) => rowView(r, accounts.get(r.platform_account_id!)!, now)),
    created_by: by,
  };
}

// ---- Reject ----

/**
 * Deletes the approver's pending rows of the group (conditional on each still being pending on the
 * same account), leaving the upload. nothing_pending when none was still pending at the delete.
 */
export async function rejectGroup(web: WebActor, groupId: string): Promise<{ group_id: string; deleted: string[] }> {
  const { rows, accounts } = await loadApprovable(web, groupId, "reject");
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
  return { group_id: groupId, deleted };
}

// ---- Approve ----

export type ApproveResult = { group_id: string; approved: string[]; scheduled_for: Record<string, string> };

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

/**
 * Checks a row's choices against what is still open on it: choices_missing for an open one not
 * made; validation_failed for a choice on something that is not open (already decided when the
 * post was prepared, or another platform's).
 */
function checkChoicesOpen(row: ApprovalRow, account: ApproverAccount, c: RowChoice | undefined): void {
  const needs = rowNeeds(row);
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
  const path = `choices.${row.id}`;
  const notOpen = (field: string, what: string) => validationError(`${path}.${field}`, `${label(account)} has no open choice for ${what}; reload the page`);
  if (c?.tiktok && row.provider !== "tiktok") throw notOpen("tiktok", "TikTok settings");
  if (c?.pinterest && !needs.includes("board_id")) throw notOpen("pinterest.board_id", "a board");
  if (c?.youtube && row.provider !== "youtube") throw notOpen("youtube", "YouTube settings");
  if (c?.youtube?.privacy_status !== undefined && !needs.includes("privacy_status")) throw notOpen("youtube.privacy_status", "privacy");
  if (c?.youtube?.made_for_kids !== undefined && !needs.includes("made_for_kids")) throw notOpen("youtube.made_for_kids", "made for kids");
}

/**
 * The TikTok settings to store for a row, after checking the person's choices on the server with
 * the composer's own rules (tiktokValidationError, the branded-content rule) against creator info
 * fetched now for that account, the account's privacy options and the video's length.
 */
async function tiktokChoiceSettings(web: WebActor, row: ApprovalRow, account: ApproverAccount, c: TikTokChoice, videoDuration: number | null): Promise<Settings> {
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
  let problem = tiktokValidationError({ creatorError, aggregate, choices, videoDuration });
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

/** The chosen board must be one of the account's boards, as Pinterest lists them now. */
async function checkPinterestBoard(web: WebActor, row: ApprovalRow, account: ApproverAccount, boardId: string): Promise<void> {
  const path = `choices.${row.id}.pinterest.board_id`;
  const result = await fetchPinterestBoards({ teamId: web.teamId, accountId: account.id, userId: web.userId });
  if (!result.ok) {
    throw validationError(path, `Clip Dash couldn't check the boards of ${label(account)} with Pinterest. Try again; if it keeps failing, reconnect the account in Settings`);
  }
  if (!result.boards.some((b) => b.id === boardId)) throw validationError(path, `this board is not one of ${label(account)}'s boards; choose one from the list`);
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

/** The probed length of each upload the rows post (null when unknown). */
async function uploadDurations(teamId: string, rows: ApprovalRow[]): Promise<Map<string, number | null>> {
  const ids = [...new Set(rows.map((r) => r.upload_id).filter((x): x is string => !!x))];
  const out = new Map<string, number | null>();
  if (ids.length === 0) return out;
  const { data, error } = await supabaseAdmin.from("uploads").select("id, duration_seconds").eq("team_id", teamId).in("id", ids);
  if (error) throw new Error(`approval upload lookup failed: ${error.code ?? ""}`.trim());
  for (const u of (data ?? []) as Array<{ id: string; duration_seconds: number | null }>) out.set(u.id, u.duration_seconds ?? null);
  return out;
}

/**
 * Approves the approver's pending rows of the group, all or nothing. In order: the rows (same
 * visibility as the view); content_version; per row, the platform not off, nothing that would
 * fail, every open choice made and no other; TikTok choices against creator info, Pinterest
 * boards against the account; X's rules; caps at the time each post will go out (a passed time
 * becomes now; the rows count against each other, not themselves); the project YouTube guard.
 * Then one api_approve_rows call, conditional on each row still being pending with the exact
 * pending_since read here: false (something changed) is content_changed and nothing is approved.
 */
export async function approveGroup(web: WebActor, groupId: string, input: ApproveInput): Promise<ApproveResult> {
  const body = parseValue(ApproveBody, input);
  const { rows, accounts } = await loadApprovable(web, groupId, "approve");
  if (body.content_version !== contentVersion(rows.map(contentRow))) throw apiError("content_changed");
  const choices = body.choices ?? {};
  const ids = rows.map((r) => r.id);
  const stray = Object.keys(choices).find((k) => !ids.includes(k));
  if (stray) throw validationError(`choices.${stray}`, "this is not a post waiting for your approval in this group; reload the page");
  const accountOf = (row: ApprovalRow) => accounts.get(row.platform_account_id!)!;

  for (const row of rows) {
    const account = accountOf(row);
    if (publishModeFor(account.provider, web.teamId) === "off") {
      throw apiError("platform_disabled", { platform: PLATFORM_LABELS[account.provider], account_id: account.id });
    }
    const text = publishedText({ provider: account.provider, title: row.title ?? null, description: row.description ?? null, settings: rowSettings(row) });
    if (text.will_fail) throw validationError(row.id, `${label(account)}: ${text.will_fail}`);
    checkChoicesOpen(row, account, choices[row.id]);
  }

  // Each row's write: its exact pending_since, the time it goes out, and the choices merged into its stored settings.
  const now = Date.now();
  const nowIso = new Date(now).toISOString();
  const durations = await uploadDurations(web.teamId, rows);
  const writes: Array<Record<string, unknown>> = [];
  const goesOutAt: Date[] = [];
  for (const row of rows) {
    const account = accountOf(row);
    const c = choices[row.id];
    const stored = rowSettings(row) ?? {};
    const scheduledMs = row.scheduled_for ? Date.parse(row.scheduled_for) : NaN;
    const passed = Number.isNaN(scheduledMs) || scheduledMs <= now;
    goesOutAt.push(new Date(passed ? now : scheduledMs));
    const write: Record<string, unknown> = { id: row.id, pending_since: row.pending_since ?? null, ...(passed ? { scheduled_for: nowIso } : {}) };
    if (c?.tiktok) {
      const tiktokSettings = await tiktokChoiceSettings(web, row, account, c.tiktok, row.upload_id ? (durations.get(row.upload_id) ?? null) : null);
      Object.assign(write, { privacy_status: c.tiktok.privacy_level, tiktok_settings: { ...stored, ...tiktokSettings } });
    }
    if (c?.youtube) {
      if (c.youtube.privacy_status !== undefined) write.privacy_status = c.youtube.privacy_status;
      if (c.youtube.made_for_kids !== undefined) write.youtube_settings = { ...stored, made_for_kids: c.youtube.made_for_kids };
    }
    if (c?.pinterest) {
      await checkPinterestBoard(web, row, account, c.pinterest.board_id);
      write.pinterest_settings = { ...stored, board_id: c.pinterest.board_id };
    }
    writes.push(write);
  }

  await checkXRules(web, rows, accounts);
  for (let i = 0; i < rows.length; i++) {
    const together = goesOutAt.filter((_, j) => j !== i && rows[j].platform_account_id === rows[i].platform_account_id);
    await checkAccountCap(accountOf(rows[i]), goesOutAt[i], ids, together);
  }
  const youtubeApiRows = rows.filter((r) => r.provider === "youtube" && (r.source === "api" || r.source === "mcp")).length;
  await checkProjectYouTubeGuard(youtubeApiRows, new Date(now), ids);

  const { data, error } = await supabaseAdmin.rpc("api_approve_rows", { p_team_id: web.teamId, p_approved_by: web.userId, p_rows: writes });
  if (error) throw new Error(`approval write failed: ${error.code ?? ""}`.trim());
  if (data !== true) throw apiError("content_changed");

  const n = rows.length;
  const moved = rows.filter((_, i) => writes[i].scheduled_for !== undefined).length;
  await audit(auditEntryFor(web, "group_approved", "ok", { type: "post_group", id: groupId }, `${n} post${n === 1 ? "" : "s"} approved${moved ? `, ${moved} to post now` : ""}`));
  return {
    group_id: groupId,
    approved: ids,
    scheduled_for: Object.fromEntries(rows.map((r, i) => [r.id, goesOutAt[i].toISOString()])),
  };
}
