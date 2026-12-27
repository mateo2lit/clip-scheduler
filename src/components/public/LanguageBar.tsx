"use client";

import { useEffect, useState } from "react";
import { X } from "@phosphor-icons/react/dist/ssr";
import { LOCALE_INFO, localePath, type Locale } from "@/lib/i18n/locales";
import { dismissLanguageBar, LANGUAGE_OFFERS, languageBarDismissed, offeredLocale, type OfferedLocale } from "@/lib/i18n/languageBar";

/**
 * Offers the page in the visitor's language. Drawn after the page loads and on top of it, so it never
 * moves the page or differs from the server's HTML. `path` is the page's English address.
 */
export function LanguageBar({ locale, path }: { locale: Locale; path: string }) {
  const [offer, setOffer] = useState<OfferedLocale | null>(null);

  useEffect(() => {
    setOffer(offeredLocale({
      pageLocale: locale,
      browserLanguages: navigator.languages ?? [navigator.language],
      dismissed: languageBarDismissed(),
    }));
  }, [locale]);

  if (!offer) return null;
  const text = LANGUAGE_OFFERS[offer];
  return (
    <aside
      lang={LOCALE_INFO[offer].htmlLang}
      aria-label={LOCALE_INFO[offer].name}
      className="fixed inset-x-3 bottom-3 z-50 mx-auto flex max-w-md items-center justify-between gap-3 rounded-2xl border border-white/15 bg-[#14141c] py-2 pl-4 pr-2 text-sm text-white/80 shadow-[0_12px_40px_rgba(0,0,0,0.6)]"
    >
      <span className="hidden sm:inline">{text.text}</span>
      <a
        href={localePath(offer, path)}
        hrefLang={LOCALE_INFO[offer].hreflang}
        onClick={() => dismissLanguageBar()}
        className="rounded-full bg-white px-4 py-2 font-semibold text-black transition-colors hover:bg-white/90"
      >
        {text.action}
      </a>
      <button
        type="button"
        aria-label={text.dismiss}
        onClick={() => { dismissLanguageBar(); setOffer(null); }}
        className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-white/60 transition-colors hover:bg-white/10 hover:text-white"
      >
        <X className="h-4 w-4" weight="bold" />
      </button>
    </aside>
  );
}
