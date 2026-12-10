// The approval flow for posts prepared through the API. This file: the "needs your approval" email.
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { sendApprovalNeededEmail } from "@/lib/email";
import { approvalUrl } from "@/lib/apiV1/urls";
import { accountDisplayName } from "@/lib/apiV1/schemas";
import { rateLimit } from "./limits";

/** At most one approval email per post group in this window (then again if rows are still pending). */
const APPROVAL_EMAIL_INTERVAL_MS = 30 * 60_000;

type ClaimedRow = { id: string; provider: string; platform_account_id: string | null; scheduled_for: string | null };
type AccountName = { id: string; provider: string; label: string | null; profile_name: string | null };

/**
 * Emails `userId` (the person who connected the accounts, the only one who can approve) that the
 * group's pending posts need approval. Skipped when they turned the email off; claims the group by
 * stamping approval_email_sent_at on its pending rows not emailed in the last 30 minutes; then the
 * per-user daily limit. True when an email was handed to the mailer. Never throws: a failure here
 * must not fail the request that created or edited the posts.
 */
export async function notifyApprovalNeeded(groupId: string, userId: string, keyName: string | null): Promise<boolean> {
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
      .select("id, provider, platform_account_id, scheduled_for");
    if (claim.error) throw new Error(`approval email claim failed: ${claim.error.code ?? ""}`.trim());
    const rows = (claim.data ?? []) as ClaimedRow[];
    if (rows.length === 0) return false;

    if (!(await rateLimit(`user:${userId}`, "approval_email")).allowed) return false;

    const { data: user, error: userError } = await supabaseAdmin.auth.admin.getUserById(userId);
    const to = user?.user?.email;
    if (userError || !to) throw new Error("approval email: no address for the user");

    const accountIds = [...new Set(rows.map((r) => r.platform_account_id).filter((x): x is string => !!x))];
    const names = new Map<string, string>();
    if (accountIds.length) {
      const accounts = await supabaseAdmin.from("platform_accounts").select("id, provider, label, profile_name").in("id", accountIds);
      if (accounts.error) throw new Error(`approval email account lookup failed: ${accounts.error.code ?? ""}`.trim());
      for (const a of (accounts.data ?? []) as AccountName[]) names.set(a.id, accountDisplayName(a));
    }

    await sendApprovalNeededEmail(to, {
      count: rows.length,
      platforms: [...new Set(rows.map((r) => r.provider))],
      targets: rows.map((r) => ({
        platform: r.provider,
        account: (r.platform_account_id && names.get(r.platform_account_id)) || accountDisplayName({ provider: r.provider, label: null, profile_name: null }),
        scheduledFor: r.scheduled_for,
      })),
      approvalUrl: approvalUrl(groupId),
      keyName,
    });
    return true;
  } catch (err) {
    console.error("[api] approval email not sent:", err instanceof Error ? err.message : "unknown error");
    return false;
  }
}
