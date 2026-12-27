// What every language other than English has around its pages: a layout and a not-found page.
// Server code only.
import { notFound } from "next/navigation";
import { NotFoundPage } from "@/components/public/NotFoundPage";
import { SoftwareSchema } from "@/components/public/SoftwareSchema";
import type { Locale } from "@/lib/i18n/locales";
import { getMessages } from "@/lib/i18n/messages";
import { notFoundMetadata } from "@/lib/i18n/metadata";

/** Around every page of a language. English has src/app/layout.tsx. */
export function languageLayout(locale: Locale) {
  const { site } = getMessages(locale);
  return function LanguageLayout({ children }: { children: React.ReactNode }) {
    return (
      <>
        <SoftwareSchema locale={locale} site={site} />
        {children}
      </>
    );
  };
}

/** The not-found page of a language. English has src/app/not-found.tsx. */
export function notFoundRoute(locale: Locale) {
  const { common } = getMessages(locale);
  const text = common.notFound;
  return {
    metadata: notFoundMetadata(common),
    Page: () => (text ? <NotFoundPage locale={locale} t={text} /> : null),
    /** For every other address under the language, so it shows the page above and not the English one. */
    UnknownAddress(): never {
      notFound();
    },
  };
}
