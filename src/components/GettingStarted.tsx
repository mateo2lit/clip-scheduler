"use client";

import Link from "next/link";
import { ArrowRight, Check, X as XIcon } from "@phosphor-icons/react/dist/ssr";
import type { ChecklistStep } from "@/lib/gettingStarted";
import { TRIAL_DAYS } from "@/lib/plans";

/** The first steps, on the dashboard until something has been published (see gettingStarted). */
export function GettingStarted({ steps, plan, isOwner, onDismiss }: {
  steps: ChecklistStep[];
  /** What is needed before anything can be posted. Null when a plan is running, or it isn't known. */
  plan: "trial" | "subscribe" | null;
  isOwner: boolean;
  onDismiss: () => void;
}) {
  const next = steps.find((s) => !s.done);
  return (
    <section aria-labelledby="getting-started-title" className="mb-6 rounded-3xl border border-white/10 bg-white/[0.03] p-5 sm:p-6">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2 id="getting-started-title" className="text-xl font-semibold tracking-tight text-white sm:text-[22px]">Get your first post out</h2>
          <p className="mt-2 text-sm text-white/65">{steps.filter((s) => s.done).length} of {steps.length} done</p>
        </div>
        <button
          type="button"
          onClick={onDismiss}
          aria-label="Hide this checklist"
          className="-mr-2 -mt-2 flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-white/60 transition-colors hover:bg-white/5 hover:text-white focus-visible:outline-2 focus-visible:outline-blue-300"
        >
          <XIcon className="h-4 w-4" weight="bold" />
        </button>
      </div>

      <ol className="mt-4 space-y-1">
        {steps.map((step, i) => {
          if (step !== next) {
            return (
              <li key={step.key} className="flex min-h-11 items-center gap-3 px-4 text-sm text-white/65">
                <span className="flex w-8 shrink-0 justify-center tabular-nums">
                  {step.done ? <Check className="h-5 w-5 text-emerald-300" weight="bold" /> : i + 1}
                </span>
                <span>{step.label}{step.done && <span className="sr-only"> (done)</span>}</span>
                {step.waiting && step.href && (
                  <Link href={step.href} className="ml-auto inline-flex min-h-11 shrink-0 items-center text-blue-300 hover:underline focus-visible:outline-2 focus-visible:outline-blue-300">
                    {step.hint}
                  </Link>
                )}
              </li>
            );
          }
          const row = (
            <>
              <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-gradient-to-r from-blue-400 to-purple-400 text-sm font-semibold text-black">
                {i + 1}
              </span>
              <span className="min-w-0 flex-1">
                <span className="block text-base font-semibold text-white">{step.label}</span>
                <span className="mt-1 block text-sm text-white/75">{step.hint}</span>
              </span>
              {step.href && <ArrowRight className="h-5 w-5 shrink-0 text-blue-200" weight="bold" />}
            </>
          );
          const box = "flex items-center gap-3 rounded-xl border border-blue-400/40 bg-gradient-to-r from-blue-400/[0.14] to-purple-400/10 p-4";
          return (
            <li key={step.key} aria-current="step">
              {!step.href
                ? <div className={box}>{row}</div>
                : <Link href={step.href} className={`${box} transition-colors hover:border-blue-300/70 hover:bg-white/[0.04] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-300`}>{row}</Link>}
            </li>
          );
        })}
      </ol>

      {plan && (
        <p className="mt-4 flex flex-wrap items-center justify-between gap-x-4 border-t border-white/10 pt-4 text-sm text-white/75">
          {isOwner ? (
            <>
              <span>{plan === "trial" ? `Start your ${TRIAL_DAYS}-day free trial to upload and post.` : "Choose a plan to upload and post."}</span>
              <Link href="/settings?tab=subscription" className="inline-flex min-h-11 items-center font-medium text-blue-300 hover:underline focus-visible:outline-2 focus-visible:outline-blue-300">
                {plan === "trial" ? "Start free trial" : "See plans"}
              </Link>
            </>
          ) : "Ask your team owner to choose a plan so you can upload and post."}
        </p>
      )}
    </section>
  );
}
