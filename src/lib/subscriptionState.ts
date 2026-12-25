import type Stripe from "stripe";

/**
 * What a Stripe subscription means for a team. Pure and import-free (types only), so the webhook,
 * checkout and the plan API agree and the rules can be unit-tested.
 */

export type PlanStatus = "trialing" | "active" | "past_due" | "canceled" | "inactive";

/** The `teams.plan_status` for a Stripe subscription status. */
export function planStatusFor(status: Stripe.Subscription.Status | string): PlanStatus {
  switch (status) {
    case "trialing":
      return "trialing";
    case "active":
      return "active";
    case "past_due":
      return "past_due";
    case "canceled":
    case "unpaid":
      return "canceled";
    default:
      return "inactive";
  }
}

/** Live = the customer is on it now (a failed card counts: it can still be paid). */
export function isLiveStatus(status: string): boolean {
  return status === "active" || status === "trialing" || status === "past_due";
}

const LIVE_ORDER = ["active", "trialing", "past_due"];

/** The subscription to keep when a customer has several: paid first, then trial, then past due. */
export function pickLiveSubscription<T extends { status: string }>(subscriptions: T[]): T | null {
  const live = subscriptions.filter((s) => isLiveStatus(s.status));
  live.sort((a, b) => LIVE_ORDER.indexOf(a.status) - LIVE_ORDER.indexOf(b.status));
  return live[0] ?? null;
}

const iso = (seconds: number | null | undefined) =>
  typeof seconds === "number" && Number.isFinite(seconds) ? new Date(seconds * 1000).toISOString() : null;

/** Price, renewal date and (when a cancellation is pending) the date access ends. */
export function subscriptionSummary(sub: Stripe.Subscription) {
  // The billing period and price are on the item, not on the subscription.
  const item = sub.items.data[0];
  const currentPeriodEnd = iso(item?.current_period_end);
  const cancelsAt = isLiveStatus(sub.status)
    ? iso(sub.cancel_at) ?? (sub.cancel_at_period_end ? currentPeriodEnd : null)
    : null;
  return {
    currentPeriodEnd,
    billingInterval: (item?.price?.recurring?.interval as "month" | "year" | undefined) ?? null,
    priceAmount: item?.price?.unit_amount ?? null,
    cancelsAt,
  };
}

/** The `teams` columns that mirror a subscription. */
export function teamFieldsFor(sub: Stripe.Subscription, planFor: (priceId: string) => string) {
  const priceId = sub.items.data[0]?.price?.id;
  return {
    stripe_subscription_id: sub.id,
    plan: priceId ? planFor(priceId) : "none",
    plan_status: planStatusFor(sub.status),
    trial_ends_at: iso(sub.trial_end),
  };
}
