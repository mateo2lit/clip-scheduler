import { PlatformsPage } from "@/components/public/PlatformsPage";
import { getMessages } from "@/lib/i18n/messages";
import { pageMetadata } from "@/lib/i18n/metadata";

const { common, platforms, site } = getMessages("en");

export const metadata = pageMetadata("en", "/platforms", site, platforms.list.meta);

export default function Page() {
  return <PlatformsPage locale="en" common={common} t={platforms} />;
}
