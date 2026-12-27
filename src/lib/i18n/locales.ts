// The languages the public pages come in, and their addresses. English has no prefix; every other
// language sits in a folder right after the domain (/es/platforms).
//
// To add a language: add it to LOCALES and LOCALE_INFO here, LANGUAGE_OFFERS (languageBar.ts) and
// PRICE_STYLE (planPrices.ts), add its text under messages/, copy src/app/es to its folder, and write
// a first blog article in src/content/blog/<language>/.
// TypeScript and scripts/test-i18n-pages.mjs fail until every piece is there.
import { PLATFORM_KEYS } from "../platformPages";

export const LOCALES = ["en", "es", "pt", "fr", "de"] as const;
export type Locale = (typeof LOCALES)[number];
export const DEFAULT_LOCALE = "en" satisfies Locale;

/**
 * `htmlLang` is the exact language of the text. `hreflang` is who search engines should show it to:
 * the Portuguese is Brazilian, and is offered to every Portuguese speaker.
 */
export const LOCALE_INFO: Record<Locale, { name: string; htmlLang: string; hreflang: string; ogLocale: string }> = {
  en: { name: "English", htmlLang: "en", hreflang: "en", ogLocale: "en_US" },
  es: { name: "Español", htmlLang: "es", hreflang: "es", ogLocale: "es_LA" },
  pt: { name: "Português", htmlLang: "pt-BR", hreflang: "pt", ogLocale: "pt_BR" },
  fr: { name: "Français", htmlLang: "fr", hreflang: "fr", ogLocale: "fr_FR" },
  de: { name: "Deutsch", htmlLang: "de", hreflang: "de", ogLocale: "de_DE" },
};

/**
 * English addresses of the pages that exist in every language. All other pages are English only, except
 * blog articles: each language has its own (src/lib/blog.ts).
 */
export const TRANSLATED_PATHS: readonly string[] = [
  "/", "/platforms", ...PLATFORM_KEYS.map((key) => `/platforms/${key}`), "/support", "/blog",
];

export function isLocale(value: unknown): value is Locale {
  return (LOCALES as readonly unknown[]).includes(value);
}

/**
 * The address of a page in a language: `localePath("es", "/platforms/x")` is `/es/platforms/x`.
 * A page with no translation, an outside link and an on-page `#anchor` come back unchanged.
 */
export function localePath(locale: Locale, href: string): string {
  const [, path, rest] = /^([^?#]*)(.*)$/s.exec(href)!;
  if (locale === DEFAULT_LOCALE || !TRANSLATED_PATHS.includes(path)) return href;
  return `/${locale}${path === "/" ? "" : path}${rest}`;
}

/** The hreflang set of a translated page: every language, itself included, and x-default (English). */
export function languageAlternates(path: string): Record<string, string> {
  return {
    ...Object.fromEntries(LOCALES.map((locale) => [LOCALE_INFO[locale].hreflang, localePath(locale, path)])),
    "x-default": localePath(DEFAULT_LOCALE, path),
  };
}
