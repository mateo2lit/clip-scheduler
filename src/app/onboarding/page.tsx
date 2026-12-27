"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { supabase } from "../login/supabaseClient";
import { ArrowLeft, ArrowRight, CaretDown, CaretRight, Check } from "@phosphor-icons/react/dist/ssr";
import { comingSoonNotice } from "@/lib/platformAvailability";
import { ONBOARDING_COOKIE, connectErrorMessage } from "@/lib/connectMessages";
import { setupAccounts, setupAccountName, type SetupAccount } from "@/lib/setupAccounts";
import { PLATFORM_LABELS, PlatformIcon } from "@/components/PlatformIcon";
import { PlanChargeNote } from "@/components/PlanChargeNote";
import { track } from "@/lib/funnel";
import { TRIAL_DAYS, annualSavingsPercent, planPrice, trialAvailable, type BillingPeriod, type PlanKey } from "@/lib/plans";

/** The whole path to a first post. The last step is the upload page. */
const STEPS = ["Connect", "Plan", "Post"];

/** The platform being connected, kept while the browser is away on that platform's site. */
const CONNECTING_KEY = "onboarding_connecting";

function platformLabel(provider: string) {
  return provider === "x" ? "X (Twitter)" : PLATFORM_LABELS[provider];
}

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

export default function OnboardingPage() {
  const router = useRouter();
  const [loading, setLoading] = useState(true);
  const [step, setStep] = useState(1);
  const [direction, setDirection] = useState<"forward" | "back">("forward");
  const [animating, setAnimating] = useState(false);

  const [submitting, setSubmitting] = useState(false);

  const [accounts, setAccounts] = useState<SetupAccount[]>([]);
  const { connected, providers, choices } = setupAccounts(accounts);
  const hasAccount = connected.length > 0;
  const [showMore, setShowMore] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const [showBlueskyForm, setShowBlueskyForm] = useState(false);
  const [blueskyHandle, setBlueskyHandle] = useState("");
  const [blueskyPassword, setBlueskyPassword] = useState("");
  const [blueskyConnecting, setBlueskyConnecting] = useState(false);
  const [blueskyError, setBlueskyError] = useState<string | null>(null);
  const [connecting, setConnecting] = useState<string | null>(null);
  // platform is null when the browser no longer knows which one it was
  const [connectError, setConnectError] = useState<{ platform: string | null; message: string } | null>(null);
  const [checkoutLoading, setCheckoutLoading] = useState<PlanKey | null>(null);
  const [billingPeriod, setBillingPeriod] = useState<BillingPeriod>("monthly");
  // null until it is known, so a trial is never promised to someone who already had one
  const [trial, setTrial] = useState<boolean | null>(null);

  const fetchConnectedAccounts = useCallback(async (accessToken: string) => {
    try {
      const res = await fetch("/api/platform-accounts", {
        headers: { Authorization: `Bearer ${accessToken}` },
      });
      const json = await res.json().catch(() => ({}));
      if (res.ok && json.ok && Array.isArray(json.data)) setAccounts(json.data);
    } catch {}
  }, []);

  useEffect(() => {
    (async () => {
      const { data } = await supabase.auth.getSession();
      if (!data.session) { router.replace("/login"); return; }

      const res = await fetch("/api/onboarding", {
        headers: { Authorization: `Bearer ${data.session.access_token}` },
      });
      const json = await res.json().catch(() => ({}));
      if (json.completed) { router.replace("/dashboard"); return; }

      const params = new URLSearchParams(window.location.search);
      if (params.get("step") === "plan") {
        setBillingPeriod(params.get("period") === "annual" ? "annual" : "monthly");
        setStep(2);
        window.history.replaceState({}, "", "/onboarding");
      }
      const connectedParam = params.get("connected");
      if (connectedParam) {
        track("connect_done", { platform: connectedParam });
        window.history.replaceState({}, "", "/onboarding");
      }
      const failed = connectErrorMessage(params.get("error"));
      if (failed) {
        let platform: string | null = null;
        try { platform = sessionStorage.getItem(CONNECTING_KEY); } catch {}
        track("connect_failed", { platform: platform ?? "unknown", reason: params.get("error") ?? "unknown" });
        setShowMore(true);
        setConnectError({ platform, message: failed });
        window.history.replaceState({}, "", "/onboarding");
      }

      fetch("/api/team/plan", { headers: { Authorization: `Bearer ${data.session.access_token}` } })
        .then((r) => r.json())
        .then((info) => setTrial(trialAvailable(info)))
        .catch(() => {});

      await fetchConnectedAccounts(data.session.access_token);
      setLoading(false);
    })();
  }, [router, fetchConnectedAccounts]);

  // Back can restore the page with a request still marked as pending.
  useEffect(() => {
    const onShow = (e: PageTransitionEvent) => {
      if (e.persisted) {
        setConnecting(null);
        setCheckoutLoading(null);
      }
    };
    window.addEventListener("pageshow", onShow);
    return () => window.removeEventListener("pageshow", onShow);
  }, []);

  useEffect(() => {
    if (loading) return;
    window.scrollTo(0, 0);
    heading.current?.focus({ preventScroll: true });
  }, [loading, step, connected.length]);

  const goTo = useCallback((next: number, dir: "forward" | "back") => {
    if (animating) return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      setStep(next);
      return;
    }
    setAnimating(true);
    setDirection(dir);
    setTimeout(() => {
      setStep(next);
      setAnimating(false);
    }, 220);
  }, [animating]);

  async function connectPlatform(platform: string) {
    const notice = comingSoonNotice(platform);
    if (notice?.blocksConnect) {
      alert(notice.long);
      return;
    }

    setConnecting(platform);
    setConnectError(null);
    track("connect_started", { platform });
    document.cookie = `${ONBOARDING_COOKIE}=1; path=/; max-age=1800; SameSite=Lax`;
    try { sessionStorage.setItem(CONNECTING_KEY, platform); } catch {}

    let message = "We couldn't start the connection. Check your internet and try again.";
    try {
      const { data } = await supabase.auth.getSession();
      if (!data.session) { window.location.href = "/login?redirect=/onboarding"; return; }
      const res = await fetch(`/api/auth/${platform}/start`, {
        method: "POST",
        headers: { Authorization: `Bearer ${data.session.access_token}` },
      });
      const json = await res.json().catch(() => null);
      if (res.ok && json?.url) { window.location.href = json.url; return; }
      message = res.status === 403 && json?.error
        ? json.error
        : "Something went wrong on our side. Try again, or skip this one and connect it later in Settings.";
    } catch {}
    track("connect_failed", { platform, reason: "not_started" });
    setConnectError({ platform, message });
    setConnecting(null);
  }

  async function connectBluesky() {
    setBlueskyConnecting(true);
    setBlueskyError(null);
    track("connect_started", { platform: "bluesky" });
    const { data } = await supabase.auth.getSession();
    if (!data.session) { setBlueskyConnecting(false); return; }
    try {
      const res = await fetch("/api/auth/bluesky/connect", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${data.session.access_token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ handle: blueskyHandle, appPassword: blueskyPassword }),
      });
      const json = await res.json();
      track(json.ok ? "connect_done" : "connect_failed", { platform: "bluesky" });
      if (!json.ok) {
        setBlueskyError(json.error || "Failed to connect Bluesky.");
      } else {
        setBlueskyHandle("");
        setBlueskyPassword("");
        setShowBlueskyForm(false);
        await fetchConnectedAccounts(data.session.access_token);
        setShowMore(false);
      }
    } catch {
      setBlueskyError("Something went wrong. Please try again.");
    } finally {
      setBlueskyConnecting(false);
    }
  }

  async function handleCheckout(plan: PlanKey) {
    const priceId = PRICE_IDS[plan][billingPeriod];
    if (!priceId) return;
    setCheckoutLoading(plan);
    track("checkout_started", { plan, period: billingPeriod });
    const { data } = await supabase.auth.getSession();
    if (!data.session) { setCheckoutLoading(null); return; }
    try {
      const res = await fetch("/api/stripe/checkout", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${data.session.access_token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ priceId, returnTo: "onboarding", billingPeriod }),
      });
      const json = await res.json();
      if (json.url) { window.location.href = json.url; return; }
      alert(json.error || "Couldn't open the checkout. Please try again.");
    } catch {
      alert("Couldn't open the checkout. Please try again.");
    }
    setCheckoutLoading(null);
  }

  /** Leaves for the dashboard without a plan. The checklist there leads back to what is left. */
  async function skipToDashboard() {
    setSubmitting(true);
    track("onboarding_look_around");
    const { data } = await supabase.auth.getSession();
    if (data.session) {
      await fetch("/api/onboarding", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${data.session.access_token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ platforms: providers, skipped: true }),
      }).catch(() => {});
    }
    router.replace("/dashboard");
  }

  if (loading) {
    return (
      <div role="status" className="flex min-h-screen items-center justify-center bg-[#050505]">
        <span className="sr-only">Loading setup</span>
        <div className="size-8 rounded-full border-2 border-white/10 border-t-white/60 motion-safe:animate-spin" />
      </div>
    );
  }

  const slideClass = animating
    ? direction === "forward" ? "opacity-0 translate-x-6" : "opacity-0 -translate-x-6"
    : "opacity-100 translate-x-0";
  const errorClass = "rounded-xl border border-red-400/30 bg-red-400/10 px-4 py-3 text-sm text-red-200";
  const errorByRow = choices.some(({ provider }) => provider === connectError?.platform);
  const fieldClass = "mt-1.5 h-12 w-full rounded-xl border border-white/15 bg-white/5 px-3 text-base text-white placeholder:text-white/55";

  return (
    <div className="min-h-screen overflow-x-clip bg-[#050505] text-white [&_:focus-visible]:outline-2 [&_:focus-visible]:outline-offset-4 [&_:focus-visible]:outline-blue-300">
      <header className="grid grid-cols-2 grid-rows-[56px_60px] items-center border-b border-white/10 px-4 md:grid-cols-[1fr_auto_1fr] md:grid-rows-[80px] md:px-8">
        <img src="/logo.svg" alt="Clip Dash" className="h-auto w-28 md:w-40" />
        <ol aria-label="Steps to your first post" className="col-span-2 row-start-2 flex items-start justify-center gap-2 md:col-span-1 md:col-start-2 md:row-start-1">
          {STEPS.map((label, i) => {
            const current = i + 1 === step;
            const done = i === 0 && hasAccount;
            return (
              <li key={label} aria-current={current ? "step" : undefined} className="flex items-start gap-2">
                <div className="flex w-12 flex-col items-center gap-1">
                  <span aria-hidden="true" className={`flex size-7 items-center justify-center rounded-full text-xs font-semibold ${
                    done ? "bg-emerald-400/15 text-emerald-300" : current ? "bg-white text-black" : "bg-white/10 text-white/65"
                  }`}>
                    {done ? <Check size={16} weight="bold" /> : i + 1}
                  </span>
                  <span className={`text-xs ${current ? "font-medium text-white" : "text-white/70"}`}>
                    {label}{done && <span className="sr-only"> (done)</span>}
                  </span>
                </div>
                {i < STEPS.length - 1 && (
                  <span className={`mt-3.5 h-px w-10 ${done ? "bg-emerald-400/50" : "bg-white/15"}`} />
                )}
              </li>
            );
          })}
        </ol>
        <button
          type="button"
          onClick={skipToDashboard}
          disabled={submitting}
          className="col-start-2 row-start-1 min-h-11 justify-self-end whitespace-nowrap text-sm text-white/75 underline-offset-4 hover:text-white hover:underline disabled:opacity-60 md:col-start-3"
        >
          Skip to dashboard
        </button>
      </header>

      <main className="px-4 pb-12 pt-8 sm:px-6 md:pt-12">
        <div className={`mx-auto w-full motion-safe:transition-[opacity,translate] motion-safe:duration-200 ${slideClass} ${step === 2 ? "max-w-4xl" : "max-w-2xl"}`}>
          <h1 ref={heading} tabIndex={-1} className="text-balance text-center text-[28px] font-semibold leading-tight tracking-tight outline-none sm:text-4xl">
            {step === 2 ? "Choose your plan" : hasAccount ? "Your account is connected" : "Connect one account"}
          </h1>
          {step === 1 ? (
            <>
              {hasAccount ? (
                <div className="mx-auto mt-6 max-w-md">
                  <div className="divide-y divide-emerald-300/15 rounded-3xl border border-emerald-400/30 bg-emerald-400/[0.06] px-5 sm:px-6">
                    {connected.map((account) => (
                      <div key={account.id} className="flex items-center gap-4 py-5 sm:py-6">
                        <PlatformIcon provider={account.provider} className="size-6 shrink-0" />
                        <div className="min-w-0 flex-1">
                          <p className="font-medium">{platformLabel(account.provider)}</p>
                          <p className="text-sm text-white/75 [overflow-wrap:anywhere]">{setupAccountName(account)}</p>
                        </div>
                        <Check aria-label="Connected" size={24} weight="bold" className="shrink-0 text-emerald-300" />
                      </div>
                    ))}
                  </div>
                  <button
                    type="button"
                    onClick={() => goTo(2, "forward")}
                    className="mt-5 flex h-12 w-full items-center justify-center gap-2 rounded-full bg-gradient-to-r from-blue-400 to-purple-400 font-semibold text-black hover:brightness-110"
                  >
                    Choose a plan <ArrowRight aria-hidden="true" size={18} weight="bold" />
                  </button>
                  {choices.length > 0 && (
                    <button
                      type="button"
                      aria-expanded={showMore}
                      aria-controls="platform-choices"
                      onClick={() => setShowMore((open) => !open)}
                      className="mx-auto mt-2 flex min-h-11 items-center gap-2 text-sm text-white/80 hover:text-white"
                    >
                      Connect another account
                      <CaretDown aria-hidden="true" weight="bold" className={showMore ? "rotate-180" : ""} />
                    </button>
                  )}
                </div>
              ) : (
                <p className="mx-auto mt-2 max-w-lg text-balance text-center text-[15px] text-white/70 sm:text-base">
                  Choose the account you post to most. You can add more later.
                </p>
              )}

              {connectError && !errorByRow && (
                <p role="alert" className={`mt-4 ${errorClass}`}>Your account didn&apos;t connect. {connectError.message}</p>
              )}
              <div id="platform-choices" hidden={hasAccount && !showMore}>
                <div className="mt-6 grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                  {choices.map(({ provider, reconnect }) => {
                    const name = platformLabel(provider);
                    const isBluesky = provider === "bluesky";
                    const failed = connectError?.platform === provider;
                    const action = connecting === provider ? "Connecting…"
                      : isBluesky && showBlueskyForm ? "Cancel"
                      : failed ? "Try again"
                      : reconnect.length ? "Reconnect" : "Connect";
                    const names = reconnect.map(setupAccountName).filter(Boolean).join(", ");
                    return (
                      <div key={provider} className="min-w-0">
                        <button
                          type="button"
                          onClick={() => isBluesky ? setShowBlueskyForm((open) => !open) : connectPlatform(provider)}
                          disabled={connecting !== null || blueskyConnecting}
                          aria-label={`${failed ? "Try again to connect" : action} ${name}${names ? ` (${names})` : ""}`}
                          aria-expanded={isBluesky ? showBlueskyForm : undefined}
                          className="group flex min-h-[60px] w-full items-center gap-3 rounded-xl border border-white/10 bg-white/[0.03] px-4 py-3 text-left hover:border-white/20 hover:bg-white/[0.06] motion-safe:transition-colors disabled:opacity-60"
                        >
                          <PlatformIcon provider={provider} className="size-6 shrink-0 text-white/80 group-hover:text-white" />
                          <span className="min-w-0 flex-1 font-medium text-white/90">
                            {name}
                            {names && <span className="block text-sm font-normal text-white/70 [overflow-wrap:anywhere]">{names}</span>}
                          </span>
                          <span className={`flex items-center gap-1 text-sm font-medium ${reconnect.length ? "text-amber-300" : "text-blue-300"}`}>
                            {action}
                            <CaretRight aria-hidden="true" size={14} weight="bold" className={isBluesky && showBlueskyForm ? "rotate-90" : ""} />
                          </span>
                        </button>
                        {failed && (
                          <p role="alert" className={`mt-2 ${errorClass}`}>{name} didn&apos;t connect. {connectError.message}</p>
                        )}
                        {isBluesky && showBlueskyForm && (
                          <form
                            onSubmit={(event) => { event.preventDefault(); connectBluesky(); }}
                            className="mt-2 space-y-4 rounded-3xl border border-white/10 bg-white/[0.03] p-5 sm:p-6"
                          >
                            <p className="text-sm text-white/70">
                              Use a{" "}
                              <a href="https://bsky.app/settings/app-passwords" target="_blank" rel="noopener noreferrer" className="underline hover:text-white">
                                Bluesky app password
                              </a>
                              . Keep your main password private.
                            </p>
                            <label className="block text-sm font-medium">
                              Bluesky handle
                              <input
                                type="text" required autoComplete="off" placeholder="you.bsky.social"
                                value={blueskyHandle}
                                onChange={(e) => setBlueskyHandle(e.target.value)}
                                className={fieldClass}
                              />
                            </label>
                            <label className="block text-sm font-medium">
                              App password
                              <input
                                type="password" required autoComplete="off"
                                value={blueskyPassword}
                                onChange={(e) => setBlueskyPassword(e.target.value)}
                                className={fieldClass}
                              />
                            </label>
                            {blueskyError && <p role="alert" className="text-sm text-red-300">{blueskyError}</p>}
                            <button
                              type="submit"
                              disabled={blueskyConnecting || !blueskyHandle || !blueskyPassword}
                              className="min-h-11 w-full rounded-full border border-white/15 text-sm font-medium hover:bg-white/5 disabled:opacity-60"
                            >
                              {blueskyConnecting ? "Connecting…" : "Connect Bluesky"}
                            </button>
                          </form>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
              {!hasAccount && (
                <button
                  type="button"
                  onClick={() => goTo(2, "forward")}
                  className="mx-auto mt-4 block min-h-11 px-2 text-sm text-white/75 underline-offset-4 hover:text-white hover:underline"
                >
                  Choose a plan first
                </button>
              )}
            </>
          ) : (
            <>
              <p className="mx-auto mt-2 max-w-xl text-balance text-center text-[15px] text-white/70 sm:text-base">
                {trial === true
                  ? `Try it free for ${TRIAL_DAYS} days. Cancel anytime in Settings.`
                  : "A card is needed to start. Cancel anytime in Settings."}
              </p>
              <div role="group" aria-label="Billing period" className="mx-auto my-6 flex w-fit rounded-full border border-white/10 bg-white/[0.03] p-1 text-sm">
                {(["monthly", "annual"] as const).map((period) => (
                  <button
                    key={period}
                    type="button"
                    onClick={() => setBillingPeriod(period)}
                    disabled={checkoutLoading !== null}
                    aria-pressed={billingPeriod === period}
                    className={`min-h-11 min-w-28 rounded-full px-5 font-medium motion-safe:transition-colors ${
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
                        <h2 id={`plan-${key}`} className="text-lg font-semibold tracking-tight sm:text-xl">{name}</h2>
                        <p className="mt-2 text-[15px] text-white/70 sm:text-base">{description}</p>
                      </div>
                      <div>
                        <p className="text-base text-white/70">
                          <span className="text-[40px] font-semibold leading-tight tracking-tight text-white">{price.charge}</span>
                          {annual ? "/year" : "/month"}
                        </p>
                        <div className="mt-1 flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1 text-sm text-white/70">
                          <span>{annual ? `About ${price.perMonth} a month` : "Billed monthly"}</span>
                          <span className="font-medium text-blue-300">
                            Save {annualSavingsPercent(key)}%{!annual && " annually"}
                          </span>
                        </div>
                      </div>
                      <div>
                        <button
                          type="button"
                          onClick={() => handleCheckout(key)}
                          disabled={checkoutLoading !== null || !PRICE_IDS[key][billingPeriod]}
                          aria-label={`${buttonText} for ${name}`}
                          className={`h-12 w-full rounded-full px-5 font-semibold disabled:cursor-not-allowed disabled:opacity-60 ${
                            key === "creator"
                              ? "bg-gradient-to-r from-blue-400 to-purple-400 text-black hover:brightness-110"
                              : "border border-white/15 text-white hover:bg-white/5"
                          }`}
                        >
                          {buttonText}
                        </button>
                        <PlanChargeNote plan={key} period={billingPeriod} trial={trial} />
                      </div>
                      <ul className="mt-2 space-y-3 border-t border-white/10 pt-5 text-sm text-white/80">
                        {features.map((feature) => (
                          <li key={feature} className="flex items-start gap-2">
                            <Check aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-white/65" weight="bold" />
                            {feature}
                          </li>
                        ))}
                      </ul>
                    </section>
                  );
                })}
              </div>
              <button
                type="button"
                onClick={() => goTo(1, "back")}
                className="mt-4 flex min-h-11 items-center gap-2 px-2 text-sm text-white/75 hover:text-white"
              >
                <ArrowLeft aria-hidden="true" size={16} /> Back
              </button>
            </>
          )}
        </div>
      </main>
    </div>
  );
}
