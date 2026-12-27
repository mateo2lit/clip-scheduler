// Builds the route files of each /platforms/<name> page, so every language's file is a few lines and a change to how it is
// served is made once. One file per page keeps the code of one page out of the others. Server code only.
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { PlatformDetailPage } from "@/components/public/PlatformDetailPage";
import type { Locale } from "@/lib/i18n/locales";
import { getMessages } from "@/lib/i18n/messages";
import { notFoundMetadata, pageMetadata } from "@/lib/i18n/metadata";
import { fill } from "@/lib/i18n/text";
import { isPlatformKey, PLATFORM_KEYS } from "@/lib/platformPages";

type PlatformParams = { params: Promise<{ platform: string }> };

export function platformRoute(locale: Locale) {
  const { common, platforms, site } = getMessages(locale);
  return {
    generateStaticParams: () => PLATFORM_KEYS.map((platform) => ({ platform })),
    async generateMetadata(props: PlatformParams): Promise<Metadata> {
      const params = await props.params;
      if (!isPlatformKey(params.platform)) return notFoundMetadata(common);
      const values = { platform: platforms.items[params.platform].name };
      return pageMetadata(locale, `/platforms/${params.platform}`, site, {
        title: fill(platforms.detail.meta.title, values),
        description: fill(platforms.detail.meta.description, values),
      });
    },
    async Page(props: PlatformParams) {
      const params = await props.params;
      if (!isPlatformKey(params.platform)) notFound();
      return <PlatformDetailPage locale={locale} common={common} t={platforms} platform={params.platform} />;
    },
  };
}
