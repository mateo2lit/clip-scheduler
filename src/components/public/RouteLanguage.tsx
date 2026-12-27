"use client";

import { useSelectedLayoutSegment } from "next/navigation";
import { DEFAULT_LOCALE, isLocale, LOCALE_INFO, type Locale } from "@/lib/i18n/locales";

/** The language of the open address: the first part of the path when it is a language, else English. */
function useRouteLocale(): Locale {
  const segment = useSelectedLayoutSegment();
  return isLocale(segment) ? segment : DEFAULT_LOCALE;
}

/**
 * The <html> element with the language of the page. The root layout can't see which page is inside it
 * without making every page dynamic; the router can, and pages stay static.
 */
export function HtmlRoot({ children }: { children: React.ReactNode }) {
  return <html lang={LOCALE_INFO[useRouteLocale()].htmlLang}>{children}</html>;
}

/** Shows its content on English addresses only; other languages bring their own in their layout. */
export function OnEnglishPages({ children }: { children: React.ReactNode }) {
  return useRouteLocale() === DEFAULT_LOCALE ? <>{children}</> : null;
}
