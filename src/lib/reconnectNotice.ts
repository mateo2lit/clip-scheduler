import { supabaseAdmin } from "./supabaseAdmin";
import { sendReconnectEmail } from "./email";

/** A failed payment can still be fixed, so those are customers too. */
const CUSTOMER_PLANS = ["trialing", "active", "past_due"];
const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Emails the team's owner that an account needs to be reconnected, and notes it on the account
 * (last_reconnect_email_at, which also shows the "Reconnect" badge). Not again within
 * `everyDays`, and not at all when the owner turned these emails off or is no longer a customer.
 */
export async function maybeSendReconnectEmail(
  acct: { id: string; provider: string; team_id: string; last_reconnect_email_at?: string | null },
  { everyDays = 1 }: { everyDays?: number } = {}
): Promise<void> {
  if (acct.last_reconnect_email_at) {
    const since = Date.now() - new Date(acct.last_reconnect_email_at).getTime();
    if (since < everyDays * DAY_MS) return;
  }

  const { data: team } = await supabaseAdmin
    .from("teams")
    .select("owner_id, plan_status")
    .eq("id", acct.team_id)
    .maybeSingle();

  const ownerId = team?.owner_id;
  if (!ownerId || !CUSTOMER_PLANS.includes(team.plan_status)) return;

  const { data: userRes } = await supabaseAdmin.auth.admin.getUserById(ownerId);
  const email = userRes?.user?.email;
  if (!email) return;

  const { data: prefs } = await supabaseAdmin
    .from("notification_preferences")
    .select("notify_reconnect")
    .eq("user_id", ownerId)
    .maybeSingle();

  if (prefs?.notify_reconnect === false) return; // explicitly opted out

  await sendReconnectEmail(email, acct.provider);

  await supabaseAdmin
    .from("platform_accounts")
    .update({ last_reconnect_email_at: new Date().toISOString() })
    .eq("id", acct.id);
}
