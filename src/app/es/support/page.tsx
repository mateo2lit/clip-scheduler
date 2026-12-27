import { SupportPage } from "@/components/public/SupportPage";
import { getMessages } from "@/lib/i18n/messages";
import { pageMetadata } from "@/lib/i18n/metadata";

const { common, site, support } = getMessages("es");

export const metadata = pageMetadata("es", "/support", site, support.meta);

export default function Page() {
  return <SupportPage locale="es" common={common} t={support} />;
}
