// The "needs your approval" email for posts prepared through the API. Used by posts.ts (create,
// edit, retry), the worker's claimApproval.ts and re-exported by approvals.ts.
//
// Must never import posts.ts or approvals.ts: posts.ts needs this module, and approvals.ts needs
// posts.ts, so an import back would make a cycle (see postRows.ts and
// scripts/test-route-imports.mjs).
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { sendApprovalNeededEmail } from "@/lib/email";
import { accountDisplayName } from "@/lib/apiV1/schemas";
import { approvalUrl } from "@/lib/apiV1/urls";
import { rateLimit } from "./limits";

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
 * Who approves which of the group's pending rows: the user who connected each row's account (in the
 * row's team), never the row's own user_id, and only while that user is still a member of the team
 * (team_members). Rows without an account, on an account outside their team, or on an account of a
 * user who left the team have no approver and are left out.
 */
async function approversOf(groupId: string): Promise<Map<string, string[]>> {
  const rows = await supabaseAdmin
    .from("scheduled_posts")
    .select("id, team_id, platform_account_id")
    .eq("group_id", groupId)
    .eq("status", "pending_approval");
  if (rows.error) throw new Error(`approval rows lookup failed: ${rows.error.code ?? ""}`.trim());
  const pending = (rows.data ?? []) as Array<{ id: string; team_id: string | null; platform_account_id: string | null }>;
  const accountIds = [...new Set(pending.map((r) => r.platform_account_id).filter((x): x is string => !!x))];
  const byUser = new Map<string, string[]>();
  if (accountIds.length === 0) return byUser;
  const accounts = await supabaseAdmin.from("platform_accounts").select("id, user_id, team_id").in("id", accountIds);
  if (accounts.error) throw new Error(`approval accounts lookup failed: ${accounts.error.code ?? ""}`.trim());
  const found = new Map(((accounts.data ?? []) as Array<{ id: string; user_id: string | null; team_id: string | null }>).map((a) => [a.id, a]));
  const userIds = [...new Set([...found.values()].map((a) => a.user_id).filter((x): x is string => !!x))];
  const teamIds = [...new Set([...found.values()].map((a) => a.team_id).filter((x): x is string => !!x))];
  const members = new Set<string>();
  if (userIds.length && teamIds.length) {
    const m = await supabaseAdmin.from("team_members").select("team_id, user_id").in("user_id", userIds).in("team_id", teamIds);
    if (m.error) throw new Error(`approval members lookup failed: ${m.error.code ?? ""}`.trim());
    for (const row of (m.data ?? []) as Array<{ team_id: string; user_id: string }>) members.add(`${row.team_id}:${row.user_id}`);
  }
  for (const r of pending) {
    const a = r.platform_account_id ? found.get(r.platform_account_id) : undefined;
    if (!a?.user_id || !a.team_id || a.team_id !== r.team_id) continue;
    if (!members.has(`${a.team_id}:${a.user_id}`)) continue;
    const ids = byUser.get(a.user_id) ?? [];
    if (!ids.includes(a.id)) ids.push(a.id);
    byUser.set(a.user_id, ids);
  }
  return byUser;
}

/**
 * Emails `userId` that their pending rows of the group (those on `accountIds`, the accounts they
 * connected) need approval. Skipped when they turned the email off. Claims the rows by stamping
 * approval_email_sent_at on those not emailed in the last 30 minutes, looks up the address and
 * account names, then spends the per-user daily limit and sends. Any failure after the claim
 * (lookup, daily limit, a send the mailer did not accept) releases the claim. True only when the
 * mailer accepted the email. Never throws.
 */
async function notifyApprover(groupId: string, userId: string, accountIds: string[], keyName: string | null): Promise<boolean> {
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
      .eq("status", "pending_approval")
      .in("platform_account_id", accountIds)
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

/**
 * Emails each person who connected an account with posts of the group waiting for approval (only
 * they can approve them), about their own posts only: at most once per group every 30 minutes,
 * and never when they turned the email off. True when at least one email was accepted. Never
 * throws: a failure here must not fail the request that created or edited the posts.
 */
export async function notifyApprovalNeeded(groupId: string, keyName: string | null): Promise<boolean> {
  let approvers: Map<string, string[]>;
  try {
    approvers = await approversOf(groupId);
  } catch (err) {
    console.error("[api] approval email not sent:", err instanceof Error ? err.message : "unknown error");
    return false;
  }
  let any = false;
  for (const [userId, accountIds] of approvers) {
    if (await notifyApprover(groupId, userId, accountIds, keyName)) any = true;
  }
  return any;
}

/** How long a create waits for the approval email before answering (the email never fails the request). */
const NOTIFY_WAIT_MS = 5_000;

export async function notifyWithinLimit(groupId: string, keyName: string | null): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<void>((resolve) => { timer = setTimeout(resolve, NOTIFY_WAIT_MS); });
  try {
    await Promise.race([notifyApprovalNeeded(groupId, keyName), timeout]);
  } finally {
    clearTimeout(timer);
  }
}
