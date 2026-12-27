// Builds the route files of /support, so every language's file is a few lines and a change to how it is
// served is made once. One file per page keeps the code of one page out of the others. Server code only.
import { SupportPage } from "@/components/public/SupportPage";
import type { Locale } from "@/lib/i18n/locales";
import { getMessages } from "@/lib/i18n/messages";
import { pageMetadata } from "@/lib/i18n/metadata";

export function supportRoute(locale: Locale) {
  const { common, site, support } = getMessages(locale);
  return {
    metadata: pageMetadata(locale, "/support", site, support.meta),
    Page: () => <SupportPage locale={locale} common={common} t={support} />,
  };
}
