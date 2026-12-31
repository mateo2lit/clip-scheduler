"use client";

import { useEffect, useState, Fragment, type ReactNode } from "react";
import { supabase } from "@/app/login/supabaseClient";
import {
  ShareNetwork, LinkSimple, UsersThree, Sparkle, SquaresFour, Calendar,
  Lightning, Check, Clock, ArrowRight,
} from "@phosphor-icons/react/dist/ssr";
import { ComingSoonBadge } from "@/components/ComingSoonBadge";
import { PlatformIcon, PLATFORM_LABELS } from "@/components/PlatformIcon";
import { LogoLink } from "@/components/LogoLink";
import { EnglishSuffix, SignupNote } from "@/components/public/EnglishOnly";
import { LanguageBar } from "@/components/public/LanguageBar";
import { LanguageMenu } from "@/components/public/LanguageMenu";
import { Rich } from "@/components/public/Rich";
import { DEFAULT_LOCALE, LOCALE_INFO, localePath, type Locale } from "@/lib/i18n/locales";
import type { CommonMessages } from "@/lib/i18n/messages/en/common";
import type { HomeMessages } from "@/lib/i18n/messages/en/home";
import { fill } from "@/lib/i18n/text";
import { formatPrice, PLAN_PRICES, YEARLY_DISCOUNT_PERCENT } from "@/lib/planPrices";
import { PLATFORM_KEYS } from "@/lib/platformPages";

const SUPPORT_EMAIL = "support@clipdash.org";

type FeatureKey = keyof HomeMessages["workflow"]["features"];
type FaqItem = { q: string; a: string };

const FEATURES: Record<FeatureKey, { icon: ReactNode; color: "blue" | "purple"; extra?: ReactNode }> = {
  publishing: {
    icon: <ShareNetwork className="w-6 h-6" weight="duotone" />,
    color: "blue",
    extra: (
      <div aria-hidden="true" className="mt-auto pt-6">
        <div className="flex flex-wrap items-center gap-3 rounded-2xl border border-white/10 bg-black/20 px-4 py-3">
          {PLATFORM_KEYS.map((key) => <PlatformIcon key={key} provider={key} className="h-4 w-4 text-white/75" />)}
        </div>
      </div>
    ),
  },
  clipImports: { icon: <LinkSimple className="w-6 h-6" weight="duotone" />, color: "blue" },
  accounts: { icon: <UsersThree className="w-6 h-6" weight="duotone" />, color: "purple" },
  tags: { icon: <Sparkle className="w-6 h-6" weight="duotone" />, color: "purple" },
  comments: { icon: <SquaresFour className="w-6 h-6" weight="duotone" />, color: "blue" },
  queue: { icon: <Calendar className="w-6 h-6" weight="duotone" />, color: "purple" },
};

function FaqAccordion({ title, subtitle, items }: { title: string; subtitle: string; items: FaqItem[] }) {
  const [open, setOpen] = useState<number | null>(null);
  return (
    <section className="relative z-10 mx-auto max-w-3xl px-5 py-12 sm:px-6 sm:py-16">
      <div className="text-center mb-12">
        <h2 className="text-3xl sm:text-4xl font-bold tracking-tight">{title}</h2>
        <p className="mt-4 text-white/60 text-lg">{subtitle}</p>
      </div>
      <div className="divide-y divide-white/10 rounded-2xl border border-white/10 bg-white/[0.02] overflow-hidden">
        {items.map((item, i) => (
          <div key={i}>
            <button
              type="button"
              className="flex w-full items-center justify-between gap-4 px-6 py-5 text-left transition-colors hover:bg-white/[0.03]"
              onClick={() => setOpen(open === i ? null : i)}
              aria-expanded={open === i}
            >
              <span className="text-base font-medium text-white/90">{item.q}</span>
              <span className="shrink-0 text-lg text-white/60 leading-none">{open === i ? "−" : "+"}</span>
            </button>
            {open === i && (
              <div className="px-6 pb-5 text-sm text-white/55 leading-relaxed border-t border-white/5">
                <p className="pt-4">{item.a}</p>
              </div>
            )}
          </div>
        ))}
      </div>
    </section>
  );
}

/** The home page in any language. */
export function HomePage({ locale, common, t }: { locale: Locale; common: CommonMessages; t: HomeMessages }) {
  const [user, setUser] = useState<{ email?: string } | null>(null);
  const [billingPeriod, setBillingPeriod] = useState<"monthly" | "annual">("monthly");

  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => {
      setUser(data.session?.user ?? null);
    });
  }, []);

  const to = (href: string) => localePath(locale, href);
  const money = (amount: string) => formatPrice(locale, amount);
  const faq = Object.values(t.faq.items).map(({ q, a }): FaqItem => ({ q, a: fill(a, { email: SUPPORT_EMAIL }) }));

  return (
    <main className="min-h-screen bg-[#050505] text-white relative overflow-hidden">
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{
          __html: JSON.stringify({
            "@context": "https://schema.org",
            "@type": "FAQPage",
            ...(locale === DEFAULT_LOCALE ? {} : { inLanguage: LOCALE_INFO[locale].htmlLang }),
            mainEntity: faq.map((item) => ({
              "@type": "Question",
              name: item.q,
              acceptedAnswer: {
                "@type": "Answer",
                text: item.a,
              },
            })),
          }),
        }}
      />
      {/* Nav */}
      <nav className="relative z-10 border-b border-white/5">
        <div className="mx-auto max-w-6xl px-4 py-3 sm:px-6 sm:py-4 flex items-center justify-between">
          <LogoLink className="min-w-0 [&_img]:max-h-8 [&_img]:object-contain sm:[&_img]:max-h-10 flex items-center" homeHref={to("/")} />
          <div className="flex items-center gap-1 sm:gap-3">
            {user ? (
              <>
                <span className="hidden sm:inline text-sm text-white/60">{user.email}</span>
                <a
                  href={to("/dashboard")}
                  className="inline-flex min-h-11 items-center rounded-full bg-white px-4 py-3 text-sm font-semibold text-black hover:bg-white/90 transition-colors"
                >
                  {common.openDashboard}
                </a>
              </>
            ) : (
              <>
                <a
                  href={to("/login")}
                  className="inline-flex min-h-11 items-center rounded-full border border-white/10 bg-white/5 whitespace-nowrap px-2.5 py-3 text-xs min-[380px]:text-sm text-white/70 sm:px-5 hover:bg-white/10 transition-colors"
                >
                  {common.signIn}
                </a>
                <a
                  href={to("/login?mode=signup")}
                  className="inline-flex min-h-11 items-center rounded-full bg-white whitespace-nowrap px-2.5 py-3 text-xs min-[380px]:text-sm font-semibold text-black hover:bg-white/90 transition-colors sm:px-5"
                >
                  {common.getStarted}
                </a>
              </>
            )}
          </div>
        </div>
      </nav>

      {/* Hero */}
      <section className="relative z-10 mx-auto max-w-6xl px-4 pt-10 pb-4 text-center sm:px-6 sm:pt-14 lg:pt-16">
        <div className="mb-4 text-sm font-medium text-blue-200">
          {t.hero.badge}
        </div>
        <h1 className="text-balance text-4xl font-bold leading-[1.08] tracking-tight sm:text-5xl lg:text-6xl">
          {t.hero.titleLead}{" "}
          <span className="text-blue-300">
            {t.hero.titleAccent}
          </span>
        </h1>
        <p className="mx-auto mt-4 max-w-2xl text-pretty text-base leading-relaxed text-white/75 sm:text-lg">
          {t.hero.subtitle}
        </p>
        <div className="mt-6 flex flex-wrap items-center justify-center gap-2 sm:gap-3">
          {user ? (
            <a
              href={to("/dashboard")}
              className="rounded-full bg-white px-4 py-3 text-sm sm:px-6 sm:text-base font-semibold text-black hover:bg-white/90 transition-colors"
            >
              {common.openDashboard}
            </a>
          ) : (
            <a
              href={to("/login?mode=signup")}
              className="rounded-full bg-white px-4 py-3 text-sm sm:px-6 sm:text-base font-semibold text-black hover:bg-white/90 transition-colors"
            >
              {t.hero.tryFree}
            </a>
          )}
          <a
            href="#how"
            className="rounded-full border border-white/10 bg-white/5 px-4 py-3 text-sm sm:px-6 sm:text-base text-white/70 hover:bg-white/10 transition-colors"
          >
            {t.hero.howItWorks}
          </a>
        </div>
        <SignupNote common={common} className="mt-4" />

        {!user && <p className="mt-3 text-xs text-white/65">{common.cardNote}</p>}
        <div className="mx-auto mt-6 flex max-w-md items-center justify-evenly gap-2 text-white/70" aria-label={t.hero.platformsLabel}>
          {PLATFORM_KEYS.map((key) => (
            <span key={key} title={PLATFORM_LABELS[key]}>
              <PlatformIcon provider={key} className="h-5 w-5" />
              <span className="sr-only">{PLATFORM_LABELS[key]}</span>
            </span>
          ))}
        </div>

        <picture className="mx-auto mt-7 block max-w-[390px] overflow-hidden rounded-2xl border border-white/15 bg-[#050505] sm:mt-10 sm:max-w-5xl">
          <source media="(max-width: 639px)" srcSet="/product-composer-phone.webp" width={390} height={772} />
          <img src="/product-composer-desktop.webp" width={1280} height={772} alt={t.hero.screenshotAlt} className="h-auto w-full" />
        </picture>
      </section>

      {/* Features */}
      <section aria-labelledby="workflow-heading" className="relative z-10 mx-auto max-w-6xl px-5 py-12 sm:px-6 sm:py-16">
        <div className="text-center mb-12">
          <div className="inline-flex items-center rounded-full border border-cyan-400/20 bg-cyan-400/10 px-3 py-1 text-[11px] font-semibold uppercase tracking-[0.2em] text-cyan-200">
            {t.workflow.badge}
          </div>
          <h2 id="workflow-heading" className="mt-5 text-4xl sm:text-5xl font-bold tracking-tight">
            {t.workflow.titleLead} <span className="text-blue-300">{t.workflow.titleAccent}</span>
          </h2>
          <p className="mt-4 text-slate-300 text-lg max-w-2xl mx-auto">{t.workflow.subtitle}</p>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-5">
          {Object.entries(t.workflow.features).map(([key, text]) => ({ ...text, ...FEATURES[key as FeatureKey] })).map((f) => (
            <article
              key={f.title}
              className="relative flex flex-col rounded-2xl border border-white/10 bg-white/[0.03] p-5 sm:p-6"
            >
              <div aria-hidden="true" className={`inline-flex h-12 w-12 shrink-0 items-center justify-center self-start rounded-xl ${
                f.color === "blue" ? "bg-blue-400/15 text-blue-300" : "bg-violet-400/15 text-violet-200"
              }`}>
                {f.icon}
              </div>
              <div className={`mt-5 inline-flex self-start rounded-full border px-3 py-1 text-[11px] font-medium ${
                f.color === "blue" ? "border-blue-300/20 bg-blue-400/10 text-blue-200" : "border-violet-300/25 bg-violet-400/10 text-violet-100"
              }`}>
                {f.category}
              </div>
              <h3 className="mt-4 text-xl font-semibold leading-snug tracking-tight text-white">{f.title}</h3>
              <p className="mt-3 text-sm leading-6 text-slate-300">{f.desc}</p>
              {f.extra}
            </article>
          ))}
        </div>
      </section>

      {/* How It Works */}
      <section id="how" className="relative z-10 mx-auto max-w-6xl px-5 py-12 sm:px-6 sm:py-16">
        <div className="text-center mb-14">
          <h2 className="text-3xl sm:text-4xl font-bold tracking-tight">{t.howItWorks.title}</h2>
          <p className="mt-4 text-white/60 text-lg">{t.howItWorks.subtitle}</p>
        </div>
        <div className="flex flex-col sm:flex-row gap-4">
          {Object.entries(t.howItWorks.steps).map(([key, s], i) => (
            <Fragment key={key}>
              <div className="flex-1 rounded-2xl border border-white/10 bg-white/[0.02] p-6 text-center">
                <div className="inline-flex items-center justify-center w-12 h-12 rounded-full bg-gradient-to-br from-blue-500 to-purple-500 text-sm font-bold mb-5 ring-4 ring-[#050505]">
                  {i + 1}
                </div>
                <h3 className="text-lg font-semibold">{s.title}</h3>
                <p className="mt-2 text-sm text-white/60 leading-relaxed">{s.desc}</p>
              </div>
              {i < 2 && (
                <div className="hidden sm:flex items-center justify-center shrink-0 w-6 text-white/60">
                  <ArrowRight className="w-5 h-5" weight="bold" />
                </div>
              )}
            </Fragment>
          ))}
        </div>
      </section>

      {/* Calendar Screenshot Showcase */}
      <section className="relative z-10 mx-auto max-w-6xl px-5 py-12 sm:px-6 sm:py-16">
        <div className="text-center mb-12">
          <h2 className="text-3xl sm:text-4xl font-bold tracking-tight">
            {t.calendar.titleLine1}<br className="hidden sm:block" /> {t.calendar.titleLine2}
          </h2>
          <p className="mt-4 text-white/60 text-lg max-w-2xl mx-auto">
            {t.calendar.subtitle}
          </p>
        </div>
        <div className="rounded-2xl border border-white/10 bg-white/[0.02] p-2 shadow-[0_0_60px_rgba(96,165,250,0.08)]">
          <img
            src="/product-calendar.webp"
            width={1919}
            height={899}
            loading="lazy"
            alt={t.calendar.screenshotAlt}
            className="h-auto w-full rounded-xl"
          />
        </div>
        <div className="mt-6 flex items-center justify-center flex-wrap gap-5 text-sm text-white/60">
          {[
            { dot: "bg-red-400",  name: "YouTube" },
            { dot: "bg-white/60", name: "TikTok" },
            { dot: "bg-blue-400", name: "Facebook" },
            { dot: "bg-pink-400", name: "Instagram" },
            { dot: "bg-blue-300", name: "LinkedIn" },
            { dot: "bg-sky-400",  name: "Bluesky" },
            { dot: "bg-white/60", name: "X" },
            { dot: "bg-red-500",  name: "Pinterest" },
          ].map((p) => (
            <div key={p.name} className="flex items-center gap-2">
              <div className={`w-2 h-2 rounded-full shrink-0 ${p.dot}`} />
              <span>{p.name}</span>
            </div>
          ))}
        </div>
      </section>

      {/* Link in Bio */}
      <section className="relative z-10 mx-auto max-w-6xl px-5 py-12 sm:px-6 sm:py-16">
        <div className="rounded-3xl border border-white/10 bg-white/[0.02] overflow-hidden">
          <div className="grid grid-cols-1 lg:grid-cols-2 items-center">
            {/* Left — copy */}
            <div className="p-10 lg:p-14">
              <div className="inline-flex items-center gap-2 rounded-full border border-emerald-400/25 bg-emerald-400/10 px-3.5 py-1 text-xs font-medium text-emerald-300 mb-6">
                {t.linkInBio.badge}
              </div>
              <h2 className="text-3xl sm:text-4xl font-bold tracking-tight leading-tight">
                {t.linkInBio.titleLead}{" "}
                <span className="text-emerald-300">
                  {t.linkInBio.titleAccent}
                </span>
              </h2>
              <p className="mt-5 text-white/60 text-base leading-relaxed max-w-md">
                {t.linkInBio.subtitle}
              </p>
              <ul className="mt-7 space-y-3.5">
                {Object.entries(t.linkInBio.points).map(([key, item]) => (
                  <li key={key} className="flex items-start gap-2.5 text-sm text-white/60 leading-relaxed">
                    <Check className="w-4 h-4 text-emerald-400 mt-0.5 shrink-0" weight="bold" />
                    <span>{item}</span>
                  </li>
                ))}
              </ul>
              <a
                href={to("/login?mode=signup")}
                className="mt-8 inline-block rounded-full bg-white px-7 py-3 text-sm font-semibold text-black hover:bg-white/90 transition-colors"
              >
                {t.linkInBio.claimPage}
              </a>
            </div>

            {/* Right — mock bio page */}
            <div className="relative p-10 lg:p-14 flex justify-center border-t lg:border-t-0 lg:border-l border-white/[0.07]">
              <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(circle_at_center,rgba(16,185,129,0.09),transparent_65%)]" />
              <div className="relative w-full max-w-[260px] rounded-[2rem] border border-white/12 bg-[#0a0a0a] p-5 shadow-[0_30px_80px_rgba(0,0,0,0.55)]">
                {/* Profile */}
                <div className="text-center">
                  <div className="mx-auto mb-3 h-14 w-14 rounded-full bg-gradient-to-br from-emerald-400/30 to-teal-400/20 ring-2 ring-emerald-400/40" />
                  <div className="text-sm font-semibold text-white">{t.linkInBio.example.handle}</div>
                  <div className="mt-1 text-[11px] text-white/60">{t.linkInBio.example.bio}</div>
                </div>
                {/* Links */}
                <div className="mt-5 space-y-2">
                  {Object.entries(t.linkInBio.example.links).map(([key, l]) => (
                    <div
                      key={key}
                      className="rounded-xl border border-emerald-400/20 bg-white/[0.04] py-2.5 text-center text-[11px] text-white/70"
                    >
                      {l}
                    </div>
                  ))}
                </div>
                {/* Auto-populated recent grid */}
                <div className="mt-5">
                  <div className="mb-2 text-[9px] uppercase tracking-wider text-white/60">{t.linkInBio.example.recentContent}</div>
                  <div className="grid grid-cols-3 gap-1.5">
                    {[
                      "from-red-500/35 to-red-500/10",
                      "from-pink-500/35 to-pink-500/10",
                      "from-white/25 to-white/5",
                      "from-blue-500/35 to-blue-500/10",
                      "from-sky-500/35 to-sky-500/10",
                      "from-purple-500/35 to-purple-500/10",
                    ].map((g, i) => (
                      <div key={i} className={`aspect-square rounded-md bg-gradient-to-br ${g}`} />
                    ))}
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Time Savings Value Prop */}
      <section className="relative z-10 mx-auto max-w-6xl px-5 py-12 sm:px-6 sm:py-16">
        <div className="rounded-3xl border border-white/10 bg-white/[0.02] overflow-hidden">
          <div className="grid grid-cols-1 lg:grid-cols-2">
            {/* Left — headline */}
            <div className="p-10 lg:p-14 flex flex-col justify-center border-b lg:border-b-0 lg:border-r border-white/[0.07]">
              <div className="inline-block rounded-full border border-white/10 bg-white/5 px-3.5 py-1 text-xs text-white/60 mb-6 w-fit">
                {t.timeSavings.badge}
              </div>
              <h2 className="text-3xl sm:text-4xl font-bold tracking-tight leading-tight">
                {t.timeSavings.titleLead}<br />
                <span className="text-blue-300">
                  {t.timeSavings.titleAccent}
                </span>
              </h2>
              <p className="mt-5 text-white/60 text-base leading-relaxed max-w-md">
                {t.timeSavings.problem}
              </p>
              <p className="mt-3 text-white/60 text-base leading-relaxed max-w-md">
                {t.timeSavings.solution}
              </p>
            </div>

            {/* Right — stats grid */}
            <div className="grid grid-cols-2 divide-x divide-y divide-white/[0.07]">
              {Object.entries(t.timeSavings.stats).map(([key, s]) => (
                <div key={key} className="p-5 sm:p-8 flex flex-col justify-between gap-4">
                  <div>
                    <div className="text-xl sm:text-[1.625rem] font-semibold text-white/70 line-through mb-1">{s.before}</div>
                    <div className="text-2xl sm:text-4xl font-bold text-blue-300">
                      {s.after}
                    </div>
                  </div>
                  <div>
                    <p className="text-xs text-white/55 leading-snug">{s.label}</p>
                    <p className="text-[10px] text-white/60 mt-0.5">{s.sub}</p>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      </section>

      {/* Pricing */}
      <section id="pricing" className="relative z-10 mx-auto max-w-6xl px-5 py-12 sm:px-6 sm:py-16">
        <div className="text-center mb-8">
          <div className="inline-flex items-center rounded-full border border-cyan-400/20 bg-cyan-400/10 px-3 py-1 text-[11px] font-semibold uppercase tracking-[0.2em] text-cyan-200">
            {t.pricing.badge}
          </div>
          <h2 className="mt-5 text-4xl sm:text-5xl font-bold tracking-tight">
            {t.pricing.titleLead} <span className="text-blue-300">{t.pricing.titleAccent}</span>
          </h2>
          <p className="mt-4 text-white/60 text-lg max-w-2xl mx-auto">{t.pricing.subtitle}</p>
        </div>
        {/* Billing period toggle */}
        <div className="flex flex-col items-center gap-4 mb-10">
          <div className="flex rounded-full border border-white/10 bg-white/[0.03] p-1 text-sm">
            <button
              aria-pressed={billingPeriod === "monthly"}
              onClick={() => setBillingPeriod("monthly")}
              className={`min-h-11 rounded-full px-3 sm:px-4 py-2 font-medium transition-colors ${billingPeriod === "monthly" ? "bg-white text-black" : "text-white/60 hover:text-white/90"}`}
            >
              {t.pricing.monthly}
            </button>
            <button
              aria-pressed={billingPeriod === "annual"}
              onClick={() => setBillingPeriod("annual")}
              className={`min-h-11 rounded-full px-3 sm:px-4 py-2 font-medium transition-colors ${billingPeriod === "annual" ? "bg-white text-black" : "text-white/60 hover:text-white/90"}`}
            >
              {t.pricing.yearly} <span className={`ml-1 text-xs font-bold ${billingPeriod === "annual" ? "text-black/70" : "text-emerald-400"}`}>{fill(t.pricing.yearlyDiscount, { percent: YEARLY_DISCOUNT_PERCENT })}</span>
            </button>
          </div>
          <ul className="grid gap-2 text-sm text-white/80 sm:flex sm:flex-wrap sm:justify-center sm:gap-x-6">
            {Object.entries(t.pricing.perks).map(([key, label]) => (
              <li key={key} className="flex items-start gap-2">
                <Check aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0 text-blue-300" weight="bold" />
                {label}
              </li>
            ))}
          </ul>
          {t.pricing.currencyNote && <p className="text-center text-xs text-white/60">{t.pricing.currencyNote}</p>}
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-5">
          {/* Creator */}
          <div className="relative flex flex-col rounded-2xl border border-white/10 bg-white/[0.03] p-5 sm:p-7">
            <div className="inline-flex h-10 w-10 items-center justify-center rounded-xl bg-blue-400/12 text-blue-300">
              <Lightning className="h-4 w-4" weight="fill" />
            </div>
            <div className="mt-5 inline-flex self-start rounded-full border border-blue-300/20 bg-blue-400/12 px-3 py-1 text-[11px] font-medium text-blue-200">
              {t.pricing.plans.creator.audience}
            </div>
            <h3 className="mt-4 text-2xl font-semibold">{t.pricing.plans.creator.name}</h3>
            <p className="mt-2 text-sm leading-6 text-white/60">{t.pricing.plans.creator.desc}</p>
            <div className="mt-3 mb-5">
              {billingPeriod === "annual" ? (
                <>
                  <span className="text-5xl font-bold">{money(PLAN_PRICES.creator.yearlyPerMonth)}</span>
                  <span className="text-white/60 text-sm ml-1">{t.pricing.perMonth}</span>
                  <div className="text-xs text-white/60 mt-1">{fill(t.pricing.billedYearly, { price: money(PLAN_PRICES.creator.yearly), savings: money(PLAN_PRICES.creator.yearlySavings) })}</div>
                </>
              ) : (
                <>
                  <span className="text-5xl font-bold">{money(PLAN_PRICES.creator.monthly)}</span>
                  <span className="text-white/60 text-sm ml-1">{t.pricing.perMonth}</span>
                  <div className="text-xs text-white/60 mt-1">{t.pricing.billedMonthly}</div>
                </>
              )}
            </div>
            <div className="rounded-2xl border border-white/8 bg-black/18 p-4 mb-6">
            <div className="text-sm font-semibold text-white">{t.pricing.included}</div>
            <ul className="space-y-3 text-sm text-white/68 mt-4">
              {Object.entries(t.pricing.plans.creator.features).map(([key, feature]) => (
                <li key={key} className="flex items-start gap-2">
                  <Check className="w-4 h-4 text-blue-400 mt-0.5 shrink-0" weight="bold" />
                  {feature}
                </li>
              ))}
            </ul>
            </div>
            <a
              href={to("/login?mode=signup")}
              className="block text-center rounded-full bg-white px-6 py-3.5 text-sm font-semibold text-black hover:bg-white/90 transition-colors"
            >
              {billingPeriod === "annual"
                ? fill(t.pricing.startYearly, { price: money(PLAN_PRICES.creator.yearly) })
                : fill(t.pricing.startMonthly, { price: money(PLAN_PRICES.creator.monthly) })}
            </a>
            <p className="mt-2 text-center text-xs text-white/60">{common.cardNote}</p>
          </div>

          {/* Team */}
          <div className="relative flex flex-col rounded-2xl border border-white/10 bg-white/[0.03] p-5 sm:p-7">
            <div className="absolute right-4 top-4 rounded-full border border-violet-300/25 bg-violet-300/15 px-3 py-1 text-[11px] font-semibold uppercase tracking-[0.18em] text-violet-100">
              {t.pricing.bestValue}
            </div>
            <div className="inline-flex h-10 w-10 items-center justify-center rounded-xl bg-violet-400/14 text-violet-200">
              <Clock className="h-4 w-4" weight="duotone" />
            </div>
            <div className="mt-5 inline-flex self-start rounded-full border border-violet-300/25 bg-violet-400/14 px-3 py-1 text-[11px] font-medium text-violet-100">
              {t.pricing.plans.team.audience}
            </div>
            <h3 className="mt-4 text-2xl font-semibold">{t.pricing.plans.team.name}</h3>
            <p className="mt-2 text-sm leading-6 text-white/60">{t.pricing.plans.team.desc}</p>
            <div className="mt-3 mb-5">
              {billingPeriod === "annual" ? (
                <>
                  <span className="text-5xl font-bold">{money(PLAN_PRICES.team.yearlyPerMonth)}</span>
                  <span className="text-white/60 text-sm ml-1">{t.pricing.perMonth}</span>
                  <div className="text-xs text-white/60 mt-1">{fill(t.pricing.billedYearly, { price: money(PLAN_PRICES.team.yearly), savings: money(PLAN_PRICES.team.yearlySavings) })}</div>
                </>
              ) : (
                <>
                  <span className="text-5xl font-bold">{money(PLAN_PRICES.team.monthly)}</span>
                  <span className="text-white/60 text-sm ml-1">{t.pricing.perMonth}</span>
                  <div className="text-xs text-white/60 mt-1">{t.pricing.billedMonthly}</div>
                </>
              )}
            </div>
            <div className="rounded-2xl border border-white/8 bg-black/18 p-4 mb-6">
            <div className="text-sm font-semibold text-white">{t.pricing.included}</div>
            <ul className="space-y-3 text-sm text-white/68 mt-4">
              {Object.entries(t.pricing.plans.team.features).map(([key, feature]) => (
                <li key={key} className="flex items-start gap-2">
                  <Check className={`w-4 h-4 ${key === "aiClips" ? "text-violet-300" : "text-white/30"} mt-0.5 shrink-0`} weight="bold" />
                  {key === "aiClips" ? (
                    <span><Rich text={feature} values={{ aiClips: <span className="font-medium text-white">{t.pricing.aiClips}</span> }} /></span>
                  ) : feature}
                </li>
              ))}
            </ul>
            </div>
            <a
              href={to("/login?mode=signup")}
              className="block text-center rounded-full bg-white px-6 py-3.5 text-sm font-semibold text-black hover:bg-white/90 transition-colors"
            >
              {billingPeriod === "annual"
                ? fill(t.pricing.startYearly, { price: money(PLAN_PRICES.team.yearly) })
                : fill(t.pricing.startMonthly, { price: money(PLAN_PRICES.team.monthly) })}
            </a>
            <p className="mt-2 text-center text-xs text-violet-100/70">{common.cardNote}</p>
          </div>
        </div>
      </section>

      {/* Supported Platforms */}
      <section className="relative z-10 mx-auto max-w-5xl px-5 py-12 sm:px-6 sm:py-16">
        <div className="text-center mb-12">
          <h2 className="text-3xl sm:text-4xl font-bold tracking-tight">{t.supportedPlatforms.title}</h2>
          <p className="mt-3 text-white/60 max-w-md mx-auto">
            {t.supportedPlatforms.subtitle}
          </p>
        </div>
        <div className="grid grid-cols-2 gap-2 min-[380px]:grid-cols-4 md:grid-cols-8">
          {PLATFORM_KEYS.map((key) => (
            <a
              key={key}
              href={to(`/platforms/${key}`)}
              className="group flex flex-col items-center gap-2 rounded-2xl border border-white/10 bg-white/[0.02] px-1 py-4 hover:bg-white/[0.04] hover:border-white/20 transition-all"
            >
              <PlatformIcon provider={key} className="h-6 w-6 text-white/80 group-hover:text-white" />
              <span className="text-xs sm:text-sm font-medium text-white/70 group-hover:text-white transition-colors">{PLATFORM_LABELS[key]}</span>
              <ComingSoonBadge provider={key} className="-mt-1" />
            </a>
          ))}
        </div>
      </section>

      {/* FAQ */}
      <FaqAccordion title={t.faq.title} subtitle={t.faq.subtitle} items={faq} />

      {/* Final CTA */}
      <section className="relative z-10 mx-auto max-w-4xl px-5 py-12 sm:px-6 sm:py-16 text-center">
        <h2 className="text-3xl sm:text-4xl font-bold tracking-tight">
          {t.finalCta.title}
        </h2>
        <p className="mt-4 text-white/60 text-lg max-w-xl mx-auto">
          {t.finalCta.subtitle}
        </p>
        <div className="mt-8">
          {user ? (
            <a
              href={to("/dashboard")}
              className="inline-block rounded-full bg-white px-8 py-3.5 text-base font-semibold text-black hover:bg-white/90 transition-colors"
            >
              {common.openDashboard}
            </a>
          ) : (
            <a
              href={to("/login?mode=signup")}
              className="inline-block rounded-full bg-white px-8 py-3.5 text-base font-semibold text-black hover:bg-white/90 transition-colors"
            >
              {t.finalCta.startTrial}
            </a>
          )}
        </div>
      </section>

      {/* Footer */}
      <footer className="relative z-10 border-t border-white/5">
        <div className="mx-auto max-w-6xl px-6 py-10">
          <div className="flex flex-col sm:flex-row items-center justify-between gap-4">
            <div className="text-sm text-white/60">
              &copy; {new Date().getFullYear()} Clip Dash. {common.footer.rights}{" "}
              {common.footer.operator}
            </div>
            <div className="flex flex-wrap items-center justify-center gap-x-6 gap-y-3 text-sm text-white/60">
              <a href={to("/dashboard")} className="hover:text-white/90 transition-colors">{common.footer.dashboard}</a>
              <a href={to("/blog")} className="hover:text-white/90 transition-colors">{common.footer.blog}</a>
              <a href={to("/platforms")} className="hover:text-white/90 transition-colors">{common.footer.platforms}</a>
              <a href={to("/support")} className="hover:text-white/90 transition-colors">{common.footer.support}</a>
              <a href={to("/terms")} className="hover:text-white/90 transition-colors">{common.footer.terms}<EnglishSuffix common={common} /></a>
              <a href={to("/privacy")} className="hover:text-white/90 transition-colors">{common.footer.privacy}<EnglishSuffix common={common} /></a>
              <a href="#pricing" className="hover:text-white/90 transition-colors">{common.footer.pricing}</a>
            </div>
          </div>
          <div className="mt-6 flex justify-center">
            <LanguageMenu locale={locale} path="/" label={common.languageLabel} />
          </div>
        </div>
      </footer>
      <LanguageBar locale={locale} path="/" />
    </main>
  );
}
