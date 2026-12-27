import { HomePage } from "@/components/public/HomePage";
import { getMessages } from "@/lib/i18n/messages";
import { pageMetadata } from "@/lib/i18n/metadata";

const { common, home, site } = getMessages("en");

export const metadata = pageMetadata("en", "/", site);

export default function Page() {
  return <HomePage locale="en" common={common} t={home} />;
}
