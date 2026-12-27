"use client";

import { chargeNote, type BillingPeriod, type PlanKey } from "@/lib/plans";

/** The line under a plan's button: a card is needed, how much is charged, and when. */
export function PlanChargeNote({ plan, period, trial }: { plan: PlanKey; period: BillingPeriod; trial: boolean | null }) {
  return (
    <p className="mt-3 text-balance text-center text-sm leading-5 text-white/80">
      {chargeNote({ plan, period, trial, now: new Date() })}
    </p>
  );
}
