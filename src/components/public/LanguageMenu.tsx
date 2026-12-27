"use client";

import { GlobeSimple } from "@phosphor-icons/react/dist/ssr";
import { LOCALE_INFO, LOCALES, localePath, type Locale } from "@/lib/i18n/locales";
import { dismissLanguageBar } from "@/lib/i18n/languageBar";

/**
 * Links to the same page in each language, for the footer. `path` is the page's English address.
 * Plain links, so search engines follow them and the new page loads with its own <html lang>.
 */
export function LanguageMenu({ locale, path, label }: { locale: Locale; path: string; label: string }) {
  return (
    <nav aria-label={label} className="flex flex-wrap items-center justify-center gap-x-3 gap-y-3 text-sm sm:gap-x-4 text-white/60">
      <GlobeSimple className="hidden h-4 w-4 sm:block" aria-hidden="true" />
      {LOCALES.map((other) => (
        <a
          key={other}
          href={localePath(other, path)}
          lang={LOCALE_INFO[other].htmlLang}
          hrefLang={LOCALE_INFO[other].hreflang}
          aria-current={other === locale ? "page" : undefined}
          onClick={() => dismissLanguageBar()}
          className={other === locale ? "text-white/90" : "underline underline-offset-4 decoration-white/30 hover:text-white/90 transition-colors"}
        >
          {LOCALE_INFO[other].name}
        </a>
      ))}
    </nav>
  );
}
