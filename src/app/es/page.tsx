import { HomePage } from "@/components/public/HomePage";
import { getMessages } from "@/lib/i18n/messages";
import { pageMetadata } from "@/lib/i18n/metadata";

const { common, home, site } = getMessages("es");

export const metadata = pageMetadata("es", "/", site);

export default function Page() {
  return <HomePage locale="es" common={common} t={home} />;
}
