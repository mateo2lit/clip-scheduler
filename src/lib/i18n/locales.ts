// The languages the public pages come in, and their addresses. English has no prefix; every other
// language sits in a folder right after the domain (/es/platforms).
//
// To add a language: add it to LOCALES, LOCALE_INFO and LANGUAGE_OFFERS (languageBar.ts), add its
// text under messages/, and copy src/app/es to its folder. TypeScript and
// scripts/test-i18n-*.mjs fail until every piece is there.
import { PLATFORM_KEYS } from "../platformPages";

export const LOCALES = ["en", "es"] as const;
export type Locale = (typeof LOCALES)[number];
export const DEFAULT_LOCALE = "en" satisfies Locale;

export const LOCALE_INFO: Record<Locale, { name: string; htmlLang: string; ogLocale: string }> = {
  en: { name: "English", htmlLang: "en", ogLocale: "en_US" },
  es: { name: "Español", htmlLang: "es", ogLocale: "es_LA" },
};

/** English addresses of the pages that exist in every language. All other pages are English only. */
export const TRANSLATED_PATHS: readonly string[] = [
  "/", "/platforms", ...PLATFORM_KEYS.map((key) => `/platforms/${key}`), "/support",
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
    ...Object.fromEntries(LOCALES.map((locale) => [LOCALE_INFO[locale].htmlLang, localePath(locale, path)])),
    "x-default": localePath(DEFAULT_LOCALE, path),
  };
}
