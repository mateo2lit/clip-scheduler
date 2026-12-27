"use client";

import { Check } from "@phosphor-icons/react/dist/ssr";
import { PlanChargeNote } from "@/components/PlanChargeNote";
import { annualSavingsPercent, planPrice, type BillingPeriod, type PlanKey } from "@/lib/plans";

const PLANS = [
  {
    key: "creator",
    name: "Creator",
    description: "For creators who post on their own.",
    features: [
      "Unlimited uploads and scheduled posts",
      "All 8 platforms",
      "Multiple accounts per platform",
      "AI tag suggestions",
      "One inbox for comments",
      "Analytics dashboard",
    ],
  },
  {
    key: "team",
    name: "Team",
    description: "For up to 5 people who post together.",
    features: [
      "Everything in Creator",
      "Up to 5 team members",
      "Shared accounts and scheduling",
      "Permissions by role",
      "Shared uploads and comments inbox",
      "Priority email support",
    ],
  },
] as const;

const PRICE_IDS: Record<PlanKey, Record<BillingPeriod, string>> = {
  creator: {
    monthly: process.env.NEXT_PUBLIC_STRIPE_CREATOR_PRICE_ID || "",
    annual: process.env.NEXT_PUBLIC_STRIPE_CREATOR_ANNUAL_PRICE_ID || "",
  },
  team: {
    monthly: process.env.NEXT_PUBLIC_STRIPE_TEAM_PRICE_ID || "",
    annual: process.env.NEXT_PUBLIC_STRIPE_TEAM_ANNUAL_PRICE_ID || "",
  },
};

function PlanFeatures({ features }: { features: readonly string[] }) {
  return (
    <ul className="space-y-3 text-sm text-white/80">
      {features.map((feature) => (
        <li key={feature} className="flex items-start gap-2">
          <Check aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-white/65" weight="bold" />
          {feature}
        </li>
      ))}
    </ul>
  );
}

export function PlanCards({ billingPeriod, onPeriodChange, trial, checkoutLoading, onCheckout, heading: Heading = "h2" }: {
  billingPeriod: BillingPeriod;
  onPeriodChange: (period: BillingPeriod) => void;
  trial: boolean | null;
  checkoutLoading: PlanKey | null;
  onCheckout: (plan: PlanKey, priceId: string) => void;
  heading?: "h2" | "h3";
}) {
  return (
    <>
      <div role="group" aria-label="Billing period" className="mx-auto my-4 md:my-6 flex w-fit rounded-full border border-white/10 bg-white/[0.03] p-1 text-sm">
        {(["monthly", "annual"] as const).map((period) => (
          <button
            key={period}
            type="button"
            onClick={() => onPeriodChange(period)}
            disabled={checkoutLoading !== null}
            aria-pressed={billingPeriod === period}
            className={`focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-300 min-h-11 min-w-28 rounded-full px-5 font-medium motion-safe:transition-colors ${
              billingPeriod === period ? "bg-white text-black" : "text-white/70 hover:text-white"
            }`}
          >
            {period === "monthly" ? "Monthly" : "Annual"}
          </button>
        ))}
      </div>

      <div className="grid grid-cols-1 gap-6 md:grid-cols-2 md:gap-y-4">
        {PLANS.map(({ key, name, description, features }) => {
          const price = planPrice(key, billingPeriod);
          const annual = billingPeriod === "annual";
          const buttonText = checkoutLoading === key ? "Loading…" : trial === true ? "Start free trial" : "Continue to checkout";
          return (
            <section
              key={key}
              aria-labelledby={`plan-${key}`}
              className={`grid min-w-0 gap-4 rounded-3xl border border-white/10 bg-white/[0.03] p-5 sm:p-6 md:row-span-4 md:grid-rows-subgrid ${
                key === "creator" ? "shadow-[inset_0_80px_120px_-75px_rgba(167,139,250,0.18)]" : ""
              }`}
            >
              <div>
                <Heading id={`plan-${key}`} className="text-lg font-semibold tracking-tight sm:text-xl">{name}</Heading>
                <p className="mt-2 text-[15px] text-white/70 sm:text-base">{description}</p>
              </div>
              <div>
                <p className="text-base text-white/70">
                  <span className="mr-1.5 tabular-nums text-[40px] font-semibold leading-tight tracking-tight text-white">{price.charge}</span>
                  {annual ? "/year" : "/month"}
                </p>
                <div className="mt-1 flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1 text-sm text-white/70">
                  <span>{annual ? `About ${price.perMonth}/month` : "Billed monthly"}</span>
                  <span className="font-medium text-blue-300">
                    Save {annualSavingsPercent(key)}%{!annual && " annually"}
                  </span>
                </div>
              </div>
              <div>
                <button
                  type="button"
                  onClick={() => onCheckout(key, PRICE_IDS[key][billingPeriod])}
                  disabled={checkoutLoading !== null || !PRICE_IDS[key][billingPeriod]}
                  aria-label={`${buttonText} for ${name}`}
                  className={`h-12 w-full rounded-full px-5 font-semibold focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-blue-300 disabled:cursor-not-allowed disabled:opacity-60 ${
                    key === "creator"
                      ? "bg-gradient-to-r from-blue-400 to-purple-400 text-black hover:brightness-110"
                      : "border border-white/15 text-white hover:bg-white/5"
                  }`}
                >
                  {buttonText}
                </button>
                <PlanChargeNote plan={key} period={billingPeriod} trial={trial} />
              </div>
              <div className="mt-2 hidden border-t border-white/10 pt-5 md:block">
                <PlanFeatures features={features} />
              </div>
            </section>
          );
        })}
      </div>
      <div className="mt-6 space-y-6 md:hidden">
        {PLANS.map(({ key, name, features }) => (
          <section key={key} className="px-5 sm:px-6">
            <Heading className="mb-4 text-lg font-semibold tracking-tight sm:text-xl">{name}</Heading>
            <PlanFeatures features={features} />
          </section>
        ))}
      </div>
    </>
  );
}
