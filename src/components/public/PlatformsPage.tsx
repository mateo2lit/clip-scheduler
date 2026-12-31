import { PlatformIcon } from "@/components/PlatformIcon";
import Link from "next/link";
import { CaretRight } from "@phosphor-icons/react/dist/ssr";
import { ComingSoonBadge } from "@/components/ComingSoonBadge";
import { LogoLink } from "@/components/LogoLink";
import { EnglishSuffix, SignupNote } from "@/components/public/EnglishOnly";
import { LanguageBar } from "@/components/public/LanguageBar";
import { LanguageMenu } from "@/components/public/LanguageMenu";
import { localePath, type Locale } from "@/lib/i18n/locales";
import type { CommonMessages } from "@/lib/i18n/messages/en/common";
import type { PlatformsMessages } from "@/lib/i18n/messages/en/platforms";
import { PLATFORM_KEYS } from "@/lib/platformPages";

/** The list of platforms (/platforms) in any language. */
export function PlatformsPage({ locale, common, t }: { locale: Locale; common: CommonMessages; t: PlatformsMessages }) {
  const to = (href: string) => localePath(locale, href);

  return (
    <main className="min-h-screen bg-[#050505] text-white">
      <div className="pointer-events-none fixed inset-0 -z-10 overflow-hidden">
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

      <div className="mx-auto max-w-6xl px-4 py-9 sm:px-6 sm:py-14">
        <div className="mb-8 text-center sm:mb-12">
          <h1 className="mx-auto max-w-3xl text-balance text-3xl font-bold tracking-tight sm:text-5xl">{t.list.title}</h1>
          <p className="mt-4 text-base sm:text-lg text-white/75 max-w-2xl mx-auto">
            {t.list.subtitle}
          </p>
          <Link
            href={to("/login?mode=signup")}
            className="mt-5 inline-block rounded-full bg-white px-7 py-3 text-sm font-semibold text-black hover:bg-white/90 transition-colors"
          >
            {common.startTrial}
          </Link>
          <p className="mt-3 text-xs text-white/60">{common.cardNote}</p>
          <SignupNote common={common} />
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {PLATFORM_KEYS.map((key) => ({ key, ...t.items[key] })).map((p) => (
            <Link
              key={p.key}
              href={to(`/platforms/${p.key}`)}
              className="group rounded-2xl border border-white/10 flex flex-col bg-white/[0.03] p-4 hover:bg-white/[0.05] hover:border-white/20 transition-colors sm:p-5"
            >
              <div className="flex items-center gap-3">
                <PlatformIcon provider={p.key} className="h-6 w-6 shrink-0 text-white/85" />
                <div>
                  <div className="flex items-center gap-2">
                    <h2 className="text-lg font-semibold">{p.name}</h2>
                    <ComingSoonBadge provider={p.key} />
                  </div>
                  <p className="text-xs text-white/60 mt-0.5">{p.tagline}</p>
                </div>
              </div>
              <p className="mt-3 flex-1 text-sm text-white/70 leading-relaxed">{p.description}</p>
              <span className="mt-3 inline-flex items-center gap-1 text-sm text-blue-200 group-hover:text-white/90 transition-colors">
                {t.list.learnMore}
                <CaretRight className="w-4 h-4" weight="bold" />
              </span>
            </Link>
          ))}
        </div>
      </div>

      <footer className="border-t border-white/5 mt-10">
        <div className="mx-auto max-w-6xl px-6 py-8">
          <div className="flex flex-col sm:flex-row items-center justify-between gap-4 text-sm text-white/60">
            <span>&copy; {new Date().getFullYear()} Clip Dash</span>
            <div className="flex flex-wrap justify-center gap-x-6 gap-y-3">
              <Link href={to("/")} className="hover:text-white/90 transition-colors">{common.footer.home}</Link>
              <Link href={to("/terms")} className="hover:text-white/90 transition-colors">{common.footer.terms}<EnglishSuffix common={common} /></Link>
              <Link href={to("/privacy")} className="hover:text-white/90 transition-colors">{common.footer.privacy}<EnglishSuffix common={common} /></Link>
            </div>
          </div>
          <div className="mt-6 flex justify-center">
            <LanguageMenu locale={locale} path="/platforms" label={common.languageLabel} />
          </div>
        </div>
      </footer>
      <LanguageBar locale={locale} path="/platforms" />
    </main>
  );
}
