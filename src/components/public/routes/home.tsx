// Builds the route files of the home page, so every language's file is a few lines and a change to how it is
// served is made once. One file per page keeps the code of one page out of the others. Server code only.
import { HomePage } from "@/components/public/HomePage";
import type { Locale } from "@/lib/i18n/locales";
import { getMessages } from "@/lib/i18n/messages";
import { pageMetadata } from "@/lib/i18n/metadata";

export function homeRoute(locale: Locale) {
  const { common, home, site } = getMessages(locale);
  return {
    metadata: pageMetadata(locale, "/", site),
    Page: () => <HomePage locale={locale} common={common} t={home} />,
  };
}
