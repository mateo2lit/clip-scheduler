import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { PlatformDetailPage } from "@/components/public/PlatformDetailPage";
import { getMessages } from "@/lib/i18n/messages";
import { pageMetadata } from "@/lib/i18n/metadata";
import { fill } from "@/lib/i18n/text";
import { isPlatformKey, PLATFORM_KEYS } from "@/lib/platformPages";

const { common, platforms, site } = getMessages("en");

export function generateStaticParams() {
  return PLATFORM_KEYS.map((platform) => ({ platform }));
}

export function generateMetadata({ params }: { params: { platform: string } }): Metadata {
  if (!isPlatformKey(params.platform)) return {};
  const values = { platform: platforms.items[params.platform].name };
  return pageMetadata("en", `/platforms/${params.platform}`, site, {
    title: fill(platforms.detail.meta.title, values),
    description: fill(platforms.detail.meta.description, values),
  });
}

export default function Page({ params }: { params: { platform: string } }) {
  if (!isPlatformKey(params.platform)) notFound();
  return <PlatformDetailPage locale="en" common={common} t={platforms} platform={params.platform} />;
}
