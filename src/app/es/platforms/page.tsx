import { PlatformsPage } from "@/components/public/PlatformsPage";
import { getMessages } from "@/lib/i18n/messages";
import { pageMetadata } from "@/lib/i18n/metadata";

const { common, platforms, site } = getMessages("es");

export const metadata = pageMetadata("es", "/platforms", site, platforms.list.meta);

export default function Page() {
  return <PlatformsPage locale="es" common={common} t={platforms} />;
}
