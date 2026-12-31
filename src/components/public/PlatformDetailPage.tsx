import Link from "next/link";
import { CaretLeft, ArrowSquareOut } from "@phosphor-icons/react/dist/ssr";
import { ComingSoonBadge, ComingSoonNote } from "@/components/ComingSoonBadge";
import { LogoLink } from "@/components/LogoLink";
import { EnglishSuffix, SignupNote } from "@/components/public/EnglishOnly";
import { LanguageBar } from "@/components/public/LanguageBar";
import { LanguageMenu } from "@/components/public/LanguageMenu";
import { Rich } from "@/components/public/Rich";
import { localePath, type Locale } from "@/lib/i18n/locales";
import type { CommonMessages } from "@/lib/i18n/messages/en/common";
import type { PlatformsMessages } from "@/lib/i18n/messages/en/platforms";
import { fill } from "@/lib/i18n/text";
import type { PlatformKey } from "@/lib/platformPages";

const STYLES: Record<PlatformKey, { color: string; signupUrl: string }> = {
  youtube: {
    color: "from-red-500/[0.08] via-transparent to-transparent",
    signupUrl: "https://www.youtube.com/create_channel",
  },
  tiktok: {
    color: "from-pink-500/[0.07] via-cyan-500/[0.04] to-transparent",
    signupUrl: "https://www.tiktok.com/signup",
  },
  instagram: {
    color: "from-purple-500/[0.07] via-pink-500/[0.04] to-transparent",
    signupUrl: "https://www.instagram.com/accounts/emailsignup/",
  },
  facebook: {
    color: "from-blue-500/[0.08] via-transparent to-transparent",
    signupUrl: "https://www.facebook.com/",
  },
  linkedin: {
    color: "from-blue-600/[0.07] via-transparent to-transparent",
    signupUrl: "https://www.linkedin.com/signup",
  },
  bluesky: {
    color: "from-sky-500/[0.07] via-transparent to-transparent",
    signupUrl: "https://bsky.app",
  },
  x: {
    color: "from-white/[0.05] via-transparent to-transparent",
    signupUrl: "https://x.com/i/flow/signup",
  },
  pinterest: {
    color: "from-red-500/[0.08] via-transparent to-transparent",
    signupUrl: "https://www.pinterest.com/business/create/",
  },
};

/** The page of one platform (/platforms/<key>) in any language. */
export function PlatformDetailPage({ locale, common, t, platform }: {
  locale: Locale; common: CommonMessages; t: PlatformsMessages; platform: PlatformKey;
}) {
  const content = { ...t.items[platform], ...STYLES[platform] };
  const path = `/platforms/${platform}`;
  const to = (href: string) => localePath(locale, href);
  const named = (text: string) => fill(text, { platform: content.name });

  return (
    <main className="min-h-screen bg-[#050505] text-white">
      <div className="pointer-events-none fixed inset-0 -z-10 overflow-hidden">
        <div className={`absolute top-0 left-1/2 h-[700px] w-[900px] -translate-x-1/2 rounded-full bg-gradient-to-b ${content.color} blur-3xl`} />
      </div>

      <nav aria-label={common.mainNavLabel} className="border-b border-white/5">
        <div className="mx-auto max-w-6xl px-4 py-3 sm:px-6 sm:py-4 flex items-center justify-between gap-1 sm:gap-3">
          <LogoLink className="min-w-0 [&_img]:max-h-8 [&_img]:object-contain sm:[&_img]:max-h-10 flex items-center" homeHref={to("/")} />
          <div className="flex items-center gap-1 sm:gap-3">
            <Link href={to("/login")} className="inline-flex min-h-11 items-center whitespace-nowrap rounded-full px-2 py-3 text-xs min-[380px]:text-sm text-white/70 hover:text-white transition-colors sm:px-4">
              {common.signIn}
            </Link>
            <Link href={to("/login?mode=signup")} className="inline-flex min-h-11 items-center whitespace-nowrap rounded-full bg-white px-2.5 py-3 text-xs min-[380px]:text-sm font-semibold text-black hover:bg-white/90 transition-colors sm:px-5">
              {common.getStarted}
            </Link>
          </div>
        </div>
      </nav>

      <div className="mx-auto max-w-3xl px-5 pt-4 pb-14 sm:px-6 sm:pt-8">
        <Link href={to("/platforms")} className="inline-flex items-center gap-1 text-sm text-white/60 hover:text-white/90 transition-colors mb-5 min-h-11">
          <CaretLeft className="w-4 h-4" weight="bold" />
          {t.detail.allPlatforms}
        </Link>

        <div className="flex flex-wrap items-center gap-3">
          <h1 className="text-3xl font-bold tracking-tight sm:text-4xl">{named(t.detail.title)}</h1>
          <ComingSoonBadge provider={platform} className="!text-xs !px-2.5 !py-1" />
        </div>
        <p className="mt-4 max-w-2xl text-base leading-relaxed text-white/70 sm:text-lg">
          {named(t.detail.subtitle)}
        </p>
        <ComingSoonNote provider={platform} className="mt-5 max-w-2xl" />

        <div className="mt-5 flex flex-wrap items-center gap-2">
          <Link
            href={to("/login?mode=signup")}
            className="rounded-full bg-white px-4 py-3 text-sm sm:px-6 font-semibold text-black hover:bg-white/90 transition-colors"
          >
            {common.startTrial}
          </Link>
          <Link
            href={to("/#pricing")}
            className="rounded-full border border-white/15 bg-white/5 px-4 py-3 text-sm sm:px-6 font-medium text-white/80 hover:bg-white/10 transition-colors"
          >
            {t.detail.seePricing}
          </Link>
        </div>
        <p className="mt-3 text-xs text-white/60">{common.cardNote}</p>
        <SignupNote common={common} />
        <p className="mt-2 text-xs text-white/60">
          {named(t.detail.separateService)}
        </p>

        {/* How it works */}
        <div className="mt-9">
          <h2 className="text-xl font-semibold mb-5">{t.detail.howItWorks.title}</h2>
          <ol className="divide-y divide-white/10 overflow-hidden rounded-2xl border border-white/10 bg-white/[0.03]">
            {Object.entries(t.detail.howItWorks.steps).map(([key, step], i) => (
              <li key={key} className="flex gap-3 px-4 py-4">
                <span aria-hidden="true" className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-blue-400/15 text-xs font-semibold text-blue-200">
                  {i + 1}
                </span>
                <span className="text-sm leading-relaxed text-white/70">{named(step)}</span>
              </li>
            ))}
          </ol>
        </div>

        {/* Features */}
        <div className="mt-9">
          <h2 className="text-xl font-semibold mb-5">{named(t.detail.optionsTitle)}</h2>

          {content.note && (
            <div className="mb-5 rounded-xl border border-amber-500/25 bg-amber-500/[0.07] px-4 py-3 text-sm text-amber-200/80">
              <span className="font-medium">{t.detail.noteLabel} </span>{content.note}
            </div>
          )}

          <div className="space-y-3">
            {Object.entries(content.features).map(([key, f]) => (
              <div key={key} className="rounded-2xl border border-white/10 bg-white/[0.02] px-5 py-4">
                <p className="text-sm font-semibold text-white">{f.label}</p>
                <p className="mt-1 text-sm text-white/60">{f.detail}</p>
              </div>
            ))}
          </div>
        </div>

        <div className="mt-9 rounded-2xl border border-blue-500/20 bg-blue-500/[0.04] p-6 text-center">
          <p className="text-base font-semibold">{t.detail.ready.title}</p>
          <p className="mt-2 text-sm text-white/60">{named(t.detail.ready.text)}</p>
          <Link
            href={to("/login?mode=signup")}
            className="mt-5 inline-block rounded-full bg-white px-6 py-2.5 text-sm font-semibold text-black hover:bg-white/90 transition-colors"
          >
            {common.startTrial}
          </Link>
        </div>

        <p className="mt-10 text-center text-sm text-white/60">
          <Rich
            text={named(t.detail.noAccount)}
            values={{
              link: (
                <a
                  href={content.signupUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-white/80 underline underline-offset-2 hover:text-white transition-colors"
                >
                  {named(t.detail.openPlatform)}
                  <ArrowSquareOut className="ml-1 inline h-3.5 w-3.5" weight="bold" aria-label={common.opensInNewTab} />
                </a>
              ),
            }}
          />
        </p>
      </div>

      <footer className="border-t border-white/5 mt-10">
        <div className="mx-auto max-w-6xl px-6 py-8">
          <div className="flex flex-col sm:flex-row items-center justify-between gap-4 text-sm text-white/60">
            <span>&copy; {new Date().getFullYear()} Clip Dash</span>
            <div className="flex flex-wrap justify-center gap-x-6 gap-y-3">
              <Link href={to("/")} className="hover:text-white/90 transition-colors">{common.footer.home}</Link>
              <Link href={to("/platforms")} className="hover:text-white/90 transition-colors">{common.footer.platforms}</Link>
              <Link href={to("/terms")} className="hover:text-white/90 transition-colors">{common.footer.terms}<EnglishSuffix common={common} /></Link>
              <Link href={to("/privacy")} className="hover:text-white/90 transition-colors">{common.footer.privacy}<EnglishSuffix common={common} /></Link>
            </div>
          </div>
          <div className="mt-6 flex justify-center">
            <LanguageMenu locale={locale} path={path} label={common.languageLabel} />
          </div>
        </div>
      </footer>
      <LanguageBar locale={locale} path={path} />
    </main>
  );
}
