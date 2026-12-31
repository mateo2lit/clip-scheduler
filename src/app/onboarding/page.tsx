"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { supabase } from "../login/supabaseClient";
import { ArrowLeft, ArrowRight, CaretDown, CaretRight, Check } from "@phosphor-icons/react/dist/ssr";
import { comingSoonNotice } from "@/lib/platformAvailability";
import { ONBOARDING_COOKIE, connectErrorMessage } from "@/lib/connectMessages";
import { setupAccounts, setupAccountName, type SetupAccount } from "@/lib/setupAccounts";
import { PLATFORM_LABELS, PlatformIcon } from "@/components/PlatformIcon";
import { PlanCards } from "@/components/PlanCards";
import { track } from "@/lib/funnel";
import { TRIAL_DAYS, trialAvailable, type BillingPeriod, type PlanKey } from "@/lib/plans";

/** The whole path to a first post. The last step is the upload page. */
const STEPS = ["Connect", "Plan", "Post"];

/** The platform being connected, kept while the browser is away on that platform's site. */
const CONNECTING_KEY = "onboarding_connecting";

function platformLabel(provider: string) {
  return provider === "x" ? "X (Twitter)" : PLATFORM_LABELS[provider];
}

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
  const [connecting, setConnecting] = useState<string | null>(null);
  // platform is null when the browser no longer knows which one it was
  const [connectError, setConnectError] = useState<{ platform: string | null; message: string } | null>(null);
  const [checkoutLoading, setCheckoutLoading] = useState<PlanKey | null>(null);
  const [billingPeriod, setBillingPeriod] = useState<BillingPeriod>("monthly");
  // null until it is known, so a trial is never promised to someone who already had one
  const [free, setFree] = useState(0);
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
      if (json.code === "team_paused") { router.replace("/dashboard/paused"); return; }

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
      let platform: string | null = null;
      if (params.has("error")) {
        try { platform = sessionStorage.getItem(CONNECTING_KEY); } catch {}
      }
      const failed = connectErrorMessage(params.get("error"), platform ? platformLabel(platform) : undefined);
      if (failed) {
        track("connect_failed", { platform: platform ?? "unknown", reason: params.get("error") ?? "unknown" });
        setShowMore(true);
        setConnectError({ platform, message: failed });
        window.history.replaceState({}, "", "/onboarding");
      }

      fetch("/api/team/plan", { headers: { Authorization: `Bearer ${data.session.access_token}` } })
        .then((r) => r.json())
        .then((info) => { setTrial(trialAvailable(info)); setFree(info.free_remaining || 0); })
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
    setConnecting("bluesky");
    setConnectError(null);
    track("connect_started", { platform: "bluesky" });
    try {
      const { data } = await supabase.auth.getSession();
      if (!data.session) return;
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
        setConnectError({ platform: "bluesky", message: json.error || "Bluesky didn’t connect. Check your handle and app password and try again." });
      } else {
        setBlueskyHandle("");
        setBlueskyPassword("");
        setShowBlueskyForm(false);
        await fetchConnectedAccounts(data.session.access_token);
        setShowMore(false);
      }
    } catch {
      setConnectError({ platform: "bluesky", message: "Bluesky didn’t connect. Check your internet and try again." });
    } finally {
      setConnecting(null);
    }
  }

  async function handleCheckout(plan: PlanKey, priceId: string) {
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
  async function skipToDashboard(compose = false) {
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
    router.replace(compose ? "/uploads" : "/dashboard");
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
  const connectedHeading = connected.length > 1 ? "Your accounts are connected" : "Your account is connected";
  const fieldClass = "mt-1.5 h-12 w-full rounded-xl border border-white/15 bg-white/5 px-3 text-base text-white placeholder:text-white/55";

  return (
    <div className="min-h-screen overflow-x-clip bg-[#050505] text-white [&_:focus-visible]:outline-2 [&_:focus-visible]:outline-offset-4 [&_:focus-visible]:outline-blue-300">
      <header className="grid grid-cols-2 grid-rows-[56px_60px] items-center border-b border-white/10 px-4 md:grid-cols-[1fr_auto_1fr] md:grid-rows-[80px] md:px-8">
        <img src="/logo.svg" alt="ClipDash" className="h-auto w-28 md:w-40" />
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
          onClick={() => skipToDashboard()}
          disabled={submitting}
          className="col-start-2 row-start-1 min-h-11 justify-self-end whitespace-nowrap text-sm text-white/75 underline-offset-4 hover:text-white hover:underline disabled:opacity-60 md:col-start-3"
        >
          Skip to dashboard
        </button>
      </header>

      <main className={`px-4 pb-12 sm:px-6 ${step === 1 && hasAccount && !showMore ? "pt-[clamp(3rem,13svh,8rem)]" : "pt-8 md:pt-12"}`}>
        <div className={`mx-auto w-full motion-safe:transition-[opacity,translate] motion-safe:duration-200 ${slideClass} ${step === 2 ? "max-w-4xl" : "max-w-2xl"}`}>
          <h1 ref={heading} tabIndex={-1} className="text-balance text-center text-[28px] font-semibold leading-tight tracking-tight outline-none sm:text-4xl">
            {step === 2 ? "Choose your plan" : hasAccount ? connectedHeading : "Connect one account"}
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
                    onClick={() => free ? skipToDashboard(true) : goTo(2, "forward")}
                    className="mt-5 flex h-12 w-full items-center justify-center gap-2 rounded-full bg-gradient-to-r from-blue-400 to-purple-400 font-semibold text-black hover:brightness-110"
                  >
                    {free ? "Create a free post" : "Choose a plan"} <ArrowRight aria-hidden="true" size={18} weight="bold" />
                  </button>
                  {free > 0 && <p className="mt-3 text-center text-sm text-white/75">{free} free {free === 1 ? "post" : "posts"} left. No card needed. AI Clips and links on X require a plan.</p>}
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
                  Choose the account you post to most. <span className="block sm:inline">You can add more later.</span>
                </p>
              )}

              <div id="platform-choices" hidden={hasAccount && !showMore}>
                <div className="mt-6 grid grid-cols-1 gap-2 sm:grid-cols-2 sm:gap-2.5">
                  {connectError && (
                    <p id="connect-error" role="alert" className="col-span-full rounded-xl border border-red-400/30 bg-red-400/10 px-4 py-3 text-pretty text-sm text-red-200 [overflow-wrap:anywhere]">
                      {connectError.message}
                    </p>
                  )}
                  {choices.map(({ provider, reconnect }) => {
                    const name = platformLabel(provider);
                    const isBluesky = provider === "bluesky";
                    const active = connecting === provider;
                    const failed = connectError?.platform === provider;
                    const action = active ? "Connecting…"
                      : isBluesky && showBlueskyForm ? "Cancel"
                      : failed ? "Try again"
                      : reconnect.length ? "Reconnect" : "Connect";
                    const names = reconnect.map(setupAccountName).filter(Boolean).join(", ");
                    return (
                      <div key={provider} className="min-w-0">
                        <button
                          type="button"
                          onClick={() => {
                            if (!isBluesky) return connectPlatform(provider);
                            setConnectError(null);
                            setShowBlueskyForm((open) => !open);
                          }}
                          disabled={connecting !== null}
                          aria-busy={active}
                          aria-describedby={failed ? "connect-error" : undefined}
                          aria-label={`${action === "Try again" ? "Try again to connect" : action} ${name}${names ? ` (${names})` : ""}`}
                          aria-expanded={isBluesky ? showBlueskyForm : undefined}
                          className={`group flex min-h-[52px] w-full items-center gap-3 rounded-xl border px-4 py-3 text-left motion-safe:transition-colors sm:min-h-[60px] ${
                            active ? "border-blue-400/60 bg-blue-400/10" : "border-white/10 bg-white/[0.03] enabled:hover:border-white/20 enabled:hover:bg-white/[0.06] disabled:opacity-60"
                          }`}
                        >
                          <PlatformIcon provider={provider} className="size-6 shrink-0 text-white/80 group-hover:text-white" />
                          <span className="min-w-0 flex-1 font-medium text-white/90">
                            {name}
                            {names && <span className="block text-sm font-normal text-white/70 [overflow-wrap:anywhere]">{names}</span>}
                          </span>
                          <span className={`flex items-center gap-1 text-sm font-medium ${reconnect.length && !active ? "text-amber-300" : "text-blue-300"}`}>
                            {action}
                            {active
                              ? <span aria-hidden="true" className="ml-1 size-4 rounded-full border-2 border-blue-300/25 border-t-blue-300 motion-safe:animate-spin" />
                              : <CaretRight aria-hidden="true" size={14} weight="bold" className={isBluesky && showBlueskyForm ? "rotate-90" : ""} />}
                          </span>
                        </button>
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
                            <button
                              type="submit"
                              disabled={connecting !== null || !blueskyHandle || !blueskyPassword}
                              aria-describedby={failed ? "connect-error" : undefined}
                              className="min-h-11 w-full rounded-full border border-white/15 text-sm font-medium hover:bg-white/5 disabled:opacity-60"
                            >
                              {active ? "Connecting…" : "Connect Bluesky"}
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
              {free > 0 && <button type="button" onClick={() => skipToDashboard(true)} className="mx-auto my-4 block rounded-full bg-white px-5 py-3 font-semibold text-black">Use a free post without a card</button>}
              <PlanCards
                billingPeriod={billingPeriod}
                onPeriodChange={setBillingPeriod}
                trial={trial}
                checkoutLoading={checkoutLoading}
                onCheckout={handleCheckout}
              />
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
