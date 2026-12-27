// Builds the route files of /platforms, so every language's file is a few lines and a change to how it is
// served is made once. One file per page keeps the code of one page out of the others. Server code only.
import { PlatformsPage } from "@/components/public/PlatformsPage";
import type { Locale } from "@/lib/i18n/locales";
import { getMessages } from "@/lib/i18n/messages";
import { pageMetadata } from "@/lib/i18n/metadata";

export function platformsRoute(locale: Locale) {
  const { common, platforms, site } = getMessages(locale);
  return {
    metadata: pageMetadata(locale, "/platforms", site, platforms.list.meta),
    Page: () => <PlatformsPage locale={locale} common={common} t={platforms} />,
  };
}
