/** The plans as the pricing buttons sell them. Import-free, so pages, the checkout and tests can all use it. */

/** Days before a new customer's first charge. The checkout gives Stripe this number. */
export const TRIAL_DAYS = 7;

export type PlanKey = "creator" | "team";
export type BillingPeriod = "monthly" | "annual";

const PRICE_CENTS: Record<PlanKey, Record<BillingPeriod, number>> = {
  creator: { monthly: 999, annual: 9800 },
  team: { monthly: 1999, annual: 19900 },
};

/** "$9.99", "$98", "€5". Whole amounts have no decimals. */
export function formatMoney(cents: number, currency = "usd"): string {
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: currency.toUpperCase(),
    minimumFractionDigits: cents % 100 === 0 ? 0 : 2,
  }).format(cents / 100);
}

/** What a plan costs: the amount charged each time, and what that is per month. */
export function planPrice(plan: PlanKey, period: BillingPeriod): { charge: string; perMonth: string } {
  const cents = PRICE_CENTS[plan][period];
  return { charge: formatMoney(cents), perMonth: formatMoney(period === "annual" ? Math.round(cents / 12) : cents) };
}

/** Savings compared with twelve monthly payments, rounded to a whole percent. */
export function annualSavingsPercent(plan: PlanKey): number {
  const { monthly, annual } = PRICE_CENTS[plan];
  return Math.round(100 * (1 - annual / (monthly * 12)));
}

type PlanInfo = {
  ok?: boolean;
  plan_status?: string | null;
  trial_ends_at?: string | null;
  billing_interval?: string | null;
};

/**
 * Whether the next checkout starts with a free trial: only a team that never had a subscription gets
 * one. Null when /api/team/plan didn't answer, so no page promises a trial it isn't sure of.
 */
export function trialAvailable(info: PlanInfo | null | undefined): boolean | null {
  if (!info?.ok) return null;
  return !info.trial_ends_at && !info.billing_interval && (info.plan_status ?? "inactive") === "inactive";
}

/** The day a trial started now is charged, in the reader's own time zone. */
export function firstChargeDate(now: Date): string {
  const at = new Date(now.getTime() + TRIAL_DAYS * 24 * 60 * 60 * 1000);
  return at.toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric" });
}

/** What happens to the card for the selected plan. */
export function chargeNote(opts: { plan: PlanKey; period: BillingPeriod; trial: boolean | null; now: Date }): string {
  const { charge } = planPrice(opts.plan, opts.period);
  const every = opts.period === "annual" ? "year" : "month";
  if (opts.trial === true) {
    return `Card needed. You pay nothing today. We charge ${charge} on ${firstChargeDate(opts.now)}, then every ${every}, unless you cancel before then.`;
  }
  if (opts.trial === false) {
    return `Card needed. We charge ${charge} today, then every ${every} until you cancel.`;
  }
  return `Card needed. It's ${charge} every ${every}. New customers get ${TRIAL_DAYS} days free first. The checkout shows what you pay today.`;
}
