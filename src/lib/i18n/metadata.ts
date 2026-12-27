import type { Metadata } from "next";
import { DEFAULT_LOCALE, LOCALE_INFO, LOCALES, languageAlternates, localePath, type Locale } from "./locales";
import type { CommonMessages } from "./messages/en/common";
import type { SiteMessages } from "./messages/en/site";

/** The address of a language's share image. */
export function shareImagePath(locale: Locale): string {
  return locale === DEFAULT_LOCALE ? "/opengraph-image" : `/${locale}/opengraph-image`;
}

/**
 * Title, description, canonical address and language links of a translated page. `path` is its
 * English address. English pages take their link preview from the root layout; other languages
 * state their own, because the root one is in English.
 */
export function pageMetadata(
  locale: Locale,
  path: string,
  site: SiteMessages,
  page?: { title: string; description: string },
): Metadata {
  const url = localePath(locale, path);
  const alternates = { canonical: url, languages: languageAlternates(path) };
  if (locale === DEFAULT_LOCALE) return { ...page, alternates };

  const socialTitle = page ? `${page.title} — Clip Dash` : site.title;
  const image = { url: shareImagePath(locale), width: 1200, height: 630, alt: site.shareImageAlt };
  return {
    // The root layout adds "— Clip Dash" to page titles; the home page's title is already whole.
    title: page?.title ?? { absolute: site.title },
    description: page?.description ?? site.description,
    keywords: Object.values(site.keywords),
    alternates,
    openGraph: {
      type: "website",
      siteName: "Clip Dash",
      locale: LOCALE_INFO[locale].ogLocale,
      alternateLocale: LOCALES.filter((other) => other !== locale).map((other) => LOCALE_INFO[other].ogLocale),
      title: socialTitle,
      description: page?.description ?? site.openGraphDescription,
      url,
      images: [image],
    },
    twitter: {
      card: "summary_large_image",
      title: socialTitle,
      description: page?.description ?? site.twitterDescription,
      images: [image.url],
    },
  };
}

/** Title and description of a language's not-found page. English takes them from src/app/not-found.tsx. */
export function notFoundMetadata({ notFound }: CommonMessages): Metadata {
  return notFound ? { title: notFound.title, description: notFound.description } : {};
}
