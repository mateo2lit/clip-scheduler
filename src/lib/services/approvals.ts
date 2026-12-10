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
import { sendApprovalNeededEmail } from "@/lib/email";
import { getUploadsBucket } from "@/lib/uploadsBucket";
import { apiError } from "@/lib/apiV1/errors";
import { stableStringify } from "@/lib/apiV1/stableJson";
import { approvalUrl } from "@/lib/apiV1/urls";
import { PLATFORMS, accountDisplayName, type Platform } from "@/lib/apiV1/schemas";
import type { WebActor } from "@/lib/auth/actor";
import { audit, auditEntryFor } from "./audit";
import { rateLimit } from "./limits";
import { publishedText, type PublishedText } from "./postPreview";
import { POST_COLUMNS, rowNeedsChoices, rowSettings, type PostRow } from "./posts";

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
