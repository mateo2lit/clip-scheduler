import Script from "next/script";
import { DEFAULT_LOCALE, type Locale } from "@/lib/i18n/locales";
import { shareImagePath } from "@/lib/i18n/metadata";
import type { SiteMessages } from "@/lib/i18n/messages/en/site";
import { PLAN_PRICES } from "@/lib/planPrices";

/** Describes the product to search engines, in the language of the page. */
export function SoftwareSchema({ locale, site }: { locale: Locale; site: SiteMessages }) {
  const price = PLAN_PRICES.creator.monthly;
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
            price,
            priceCurrency: "USD",
            priceSpecification: { "@type": "UnitPriceSpecification", price, priceCurrency: "USD", billingDuration: "P1M" },
          },
          featureList: Object.values(site.schemaFeatures),
          screenshot: `https://clipdash.org${shareImagePath(locale)}`,
          softwareVersion: "1.0",
        }),
      }}
    />
  );
}
