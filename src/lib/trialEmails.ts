import type Stripe from "stripe";
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { sendTrialEndingEmail, sendTrialStartedEmail } from "@/lib/email";
import { getPlanFromPriceId } from "@/lib/stripe";
import { formatMoney } from "@/lib/plans";
import { withDeadline } from "@/lib/withDeadline";

/**
 * The email when a trial starts and the one before it ends, sent from the Stripe webhook.
 *
 * Stripe can deliver the same event more than once. The webhook keeps no list of events it has seen,
 * so each email carries a key that the email service refuses to send twice within 24 hours, and
 * nothing is sent for an event older than that.
 */
const KEY_LASTS_MS = 23 * 60 * 60 * 1000;
/** Stripe gives up on a webhook that takes too long, and the plan is already saved by now. */
const SEND_WITHIN_MS = 8_000;

export type TrialEmailDetails = {
  planName: string;
  /** "$9.99", or null when Stripe didn't say. */
  amount: string | null;
  every: string;
  chargeDate: string;
  /** "2:30 PM UTC": the reader's own time zone isn't known here, and theirs may still be the day before. */
  chargeTime: string;
  hasDiscount: boolean;
  idempotencyKey: string;
};

/** What the emails say, or null when there will be no charge: not on trial, or already cancelled. */
export function trialEmailDetails(kind: "started" | "ending", sub: Stripe.Subscription): TrialEmailDetails | null {
  if (sub.status !== "trialing" || !sub.trial_end) return null;
  if (sub.cancel_at_period_end || (sub.cancel_at && sub.cancel_at <= sub.trial_end)) return null;
  const price = sub.items.data[0]?.price;
  const plan = price ? getPlanFromPriceId(price.id) : "none";
  const recurring = price?.recurring;
  const interval = recurring?.interval ?? "month";
  const count = recurring?.interval_count ?? 1;
  const end = new Date(sub.trial_end * 1000);
  return {
    planName: plan === "creator" ? "Creator" : plan === "team" ? "Team" : "ClipDash",
    amount: typeof price?.unit_amount === "number" ? formatMoney(price.unit_amount, price.currency ?? "usd") : null,
    every: count === 1 ? interval : `${count} ${interval}s`,
    chargeDate: end.toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric", timeZone: "UTC" }),
    chargeTime: `${end.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", timeZone: "UTC" })} UTC`,
    hasDiscount: (sub.discounts?.length ?? 0) > 0,
    // The date is part of the reminder's key, so an extended trial gets a reminder for its new end.
    idempotencyKey: kind === "started" ? `trial-started/${sub.id}` : `trial-ending/${sub.id}/${sub.trial_end}`,
  };
}

async function ownerEmail(teamId: string): Promise<string | null> {
  const { data, error } = await supabaseAdmin
    .from("team_members")
    .select("user_id")
    .eq("team_id", teamId)
    .eq("role", "owner")
    .limit(1)
    .maybeSingle();
  if (error) throw new Error(`owner lookup: ${error.message}`);
  if (!data) return null;
  const { data: found, error: userError } = await supabaseAdmin.auth.admin.getUserById(data.user_id);
  if (userError) throw new Error(`owner email: ${userError.message}`);
  return found?.user?.email ?? null;
}

/** Never throws, so a problem with an email can't make the webhook fail. `since` is in seconds, as Stripe has it. */
async function send(kind: "started" | "ending", teamId: string, sub: Stripe.Subscription, since: number | null | undefined): Promise<void> {
  try {
    if (!since || Date.now() - since * 1000 > KEY_LASTS_MS) return;
    const details = trialEmailDetails(kind, sub);
    if (!details) return;
    await withDeadline((async () => {
      const to = await ownerEmail(teamId);
      if (!to) return;
      await (kind === "started" ? sendTrialStartedEmail(to, details) : sendTrialEndingEmail(to, details));
    })(), SEND_WITHIN_MS, "took too long");
  } catch (e: any) {
    console.error(`Trial email (${kind}) not sent:`, e?.message);
  }
}

export function emailTrialStarted(teamId: string, sub: Stripe.Subscription): Promise<void> {
  return send("started", teamId, sub, sub.trial_start);
}

export function emailTrialEnding(teamId: string, sub: Stripe.Subscription, eventCreated: number): Promise<void> {
  return send("ending", teamId, sub, eventCreated);
}
