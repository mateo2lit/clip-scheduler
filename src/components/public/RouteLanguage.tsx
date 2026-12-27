"use client";

import Script from "next/script";
import { useSelectedLayoutSegment } from "next/navigation";
import { DEFAULT_LOCALE, isLocale, LOCALE_INFO, type Locale } from "@/lib/i18n/locales";
import { site as en } from "@/lib/i18n/messages/en/site";
import { site as es } from "@/lib/i18n/messages/es/site";

const SITE = { en, es } satisfies Record<Locale, typeof en>;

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

/** Describes the product to search engines, in the language of the page. */
export function SoftwareSchema() {
  const locale = useRouteLocale();
  const site = SITE[locale];
  return (
    <Script
      id={locale === DEFAULT_LOCALE ? "schema-software" : `schema-software-${locale}`}
      type="application/ld+json"
      strategy="afterInteractive"
      dangerouslySetInnerHTML={{
        __html: JSON.stringify({
          "@context": "https://schema.org",
          "@type": "SoftwareApplication",
          name: "Clip Dash",
          url: "https://clipdash.org",
          applicationCategory: "VideoEditingApplication",
          operatingSystem: "Web",
          description: site.schemaDescription,
          offers: {
            "@type": "Offer",
            price: "9.99",
            priceCurrency: "USD",
            priceSpecification: {
              "@type": "UnitPriceSpecification",
              price: "9.99",
              priceCurrency: "USD",
              billingDuration: "P1M",
            },
          },
          featureList: Object.values(site.schemaFeatures),
          screenshot: `https://clipdash.org${locale === DEFAULT_LOCALE ? "" : `/${locale}`}/opengraph-image`,
          softwareVersion: "1.0",
        }),
      }}
    />
  );
}
