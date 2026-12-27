"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowRight, Check, Clock } from "@phosphor-icons/react/dist/ssr";
import { supabase } from "../login/supabaseClient";
import { track } from "@/lib/funnel";
import { setupAccounts } from "@/lib/setupAccounts";
import type { PlanKey } from "@/lib/plans";

type Confirmation = {
  plan: PlanKey;
  trialing: boolean;
  trialEnds: string | null;
  noAccounts: boolean;
};

function planMessage({ plan, trialing, trialEnds }: Confirmation) {
  const name = plan === "creator" ? "Creator" : "Team";
  if (!trialing) return `Your ${name} plan is active.`;
  if (!trialEnds || !Number.isFinite(Date.parse(trialEnds))) return `Your ${name} trial has started.`;
  const date = new Date(trialEnds).toLocaleDateString("en-US", { month: "long", day: "numeric" });
  return `Your ${name} trial ends ${date}.`;
}

export default function WelcomePage() {
  const router = useRouter();
  const [confirmed, setConfirmed] = useState<Confirmation | null>(null);
  const [retry, setRetry] = useState(0);
  const [checking, setChecking] = useState(true);

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    let timer: ReturnType<typeof setTimeout>;

    async function start() {
      const { data } = await supabase.auth.getSession();
      if (signal.aborted) return;
      if (!data.session) { router.replace("/login"); return; }

      const headers = { Authorization: `Bearer ${data.session.access_token}` };
      // Only send someone to connect when we know they have no usable accounts.
      const noAccounts = fetch("/api/platform-accounts", { headers, signal })
        .then((r) => r.ok ? r.json() : null)
        .then((json) => json?.ok === true && Array.isArray(json.data) && setupAccounts(json.data).connected.length === 0)
        .catch(() => false);

      // The subscription update can arrive after the browser.
      async function check(attempt: number) {
        const info = await fetch("/api/team/plan", { headers, signal })
          .then((r) => r.ok ? r.json() : null)
          .catch(() => null);
        if (signal.aborted) return;
        if (info?.ok && (info.plan === "creator" || info.plan === "team") &&
            (info.plan_status === "active" || info.plan_status === "trialing")) {
          const trialing = info.plan_status === "trialing";
          if (trialing) track("trial_started", { plan: info.plan });
          await fetch("/api/onboarding", {
            method: "POST",
            headers: { ...headers, "Content-Type": "application/json" },
            body: JSON.stringify({}),
          }).catch(() => {});
          const connectFirst = await noAccounts;
          if (!signal.aborted) {
            setConfirmed({ plan: info.plan, trialing, trialEnds: info.trial_ends_at, noAccounts: connectFirst });
          }
        } else if (attempt < 8) {
          timer = setTimeout(() => check(attempt + 1), 800);
        } else {
          setChecking(false);
        }
      }

      await check(1);
    }

    start().catch(() => { if (!signal.aborted) setChecking(false); });
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [router, retry]);

  return (
    <main className="flex min-h-screen items-center justify-center bg-[#050505] px-4 py-8 text-white sm:px-6 [&_:focus-visible]:outline-2 [&_:focus-visible]:outline-offset-4 [&_:focus-visible]:outline-blue-300">
      <div className="w-full max-w-md rounded-3xl border border-white/10 bg-white/[0.03] p-5 text-center sm:p-6">
        <div role="status">
          {confirmed ? (
            <div className="mx-auto flex size-14 items-center justify-center rounded-full bg-emerald-400/15 text-emerald-300">
              <Check aria-hidden="true" size={30} weight="bold" />
            </div>
          ) : (
            <Clock aria-hidden="true" size={56} className="mx-auto text-white/70" />
          )}
          <h1 className={`mt-6 text-balance text-[28px] font-semibold leading-tight tracking-tight ${confirmed ? "sm:text-4xl" : "sm:text-[30px]"}`}>
            {confirmed ? "You're in" : "We're checking your plan"}
          </h1>
          <p className="mt-2 text-pretty text-[15px] text-white/75 sm:text-base">
            {confirmed ? planMessage(confirmed) : "You don’t need to subscribe again."}
          </p>
        </div>

        {confirmed ? (
          <div className="mt-6">
            {confirmed.noAccounts && <p className="mb-4 text-[15px] sm:text-base">Where do you want to post?</p>}
            <Link
              href={confirmed.noAccounts ? "/settings?tab=connected" : "/uploads"}
              className="flex h-12 w-full items-center justify-center gap-2 rounded-full bg-gradient-to-r from-blue-400 to-purple-400 font-semibold text-black hover:brightness-110"
            >
              {confirmed.noAccounts ? "Connect an account" : "Upload your first video"}
              <ArrowRight aria-hidden="true" size={18} weight="bold" />
            </Link>
          </div>
        ) : (
          <button
            type="button"
            disabled={checking}
            onClick={() => { setChecking(true); setRetry((n) => n + 1); }}
            className="mt-6 min-h-11 w-full rounded-full border border-white/15 font-medium enabled:hover:bg-white/5 disabled:text-white/60"
          >
            Check again
          </button>
        )}
        {(confirmed || !checking) && (
          <Link href="/dashboard" className="mt-2 flex min-h-11 items-center justify-center text-sm text-white/80 hover:text-white">
            Go to dashboard
          </Link>
        )}
        {confirmed && <p className="mt-4 text-sm text-white/60">Cancel anytime in Settings.</p>}
      </div>
    </main>
  );
}
