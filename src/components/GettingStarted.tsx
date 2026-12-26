"use client";

import Link from "next/link";
import { CaretRight, Check, X as XIcon } from "@phosphor-icons/react/dist/ssr";
import type { ChecklistStep } from "@/lib/gettingStarted";
import { TRIAL_DAYS } from "@/lib/plans";

/** The first steps, on the dashboard until something has been published (see gettingStarted). */
export function GettingStarted({ steps, plan, onDismiss }: {
  steps: ChecklistStep[];
  /** What is needed before anything can be posted. Null when a plan is running, or it isn't known. */
  plan: "trial" | "subscribe" | null;
  onDismiss: () => void;
}) {
  const next = steps.find((s) => !s.done);
  return (
    <section aria-labelledby="getting-started-title" className="mb-6 rounded-3xl border border-violet-500/25 bg-violet-500/[0.06] p-5 sm:p-6">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2 id="getting-started-title" className="text-lg font-semibold text-white">Get your first post out</h2>
          <p className="mt-0.5 text-sm text-white/70">{steps.filter((s) => s.done).length} of {steps.length} done</p>
        </div>
        <button
          type="button"
          onClick={onDismiss}
          aria-label="Hide this checklist"
          className="-mr-2 -mt-2 flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-white/60 transition-colors hover:bg-white/5 hover:text-white"
        >
          <XIcon className="h-4 w-4" weight="bold" />
        </button>
      </div>

      <ol className="mt-4 space-y-2">
        {steps.map((step, i) => {
          const row = (
            <>
              <span className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-xs font-semibold ${step.done ? "bg-emerald-500/20 text-emerald-300" : step === next ? "bg-white text-black" : "bg-white/10 text-white/70"}`}>
                {step.done ? <Check className="h-3.5 w-3.5" weight="bold" /> : i + 1}
              </span>
              <span className="min-w-0 flex-1">
                <span className="block text-sm font-medium text-white/90">{step.label}{step.done && <span className="sr-only"> (done)</span>}</span>
                {!step.done && <span className="block text-xs text-white/70">{step.hint}</span>}
              </span>
              {!step.done && step.href && <CaretRight className="h-4 w-4 shrink-0 text-white/50" weight="bold" />}
            </>
          );
          const box = "flex min-h-[52px] items-center gap-3 rounded-2xl border border-white/10 bg-white/[0.03] px-4 py-2.5";
          return (
            <li key={step.key}>
              {step.done || !step.href
                ? <div className={box}>{row}</div>
                : <Link href={step.href} className={`${box} transition-colors hover:border-white/20 hover:bg-white/[0.06]`}>{row}</Link>}
            </li>
          );
        })}
      </ol>

      {plan && (
        <p className="mt-4 text-sm text-white/80">
          {plan === "trial" ? `Uploading and posting need the ${TRIAL_DAYS}-day free trial. ` : "Uploading and posting need a plan. "}
          <Link href="/settings?tab=subscription" className="font-medium text-violet-300 underline hover:text-violet-200">
            {plan === "trial" ? "Start it here" : "Choose one here"}
          </Link>
        </p>
      )}
    </section>
  );
}
