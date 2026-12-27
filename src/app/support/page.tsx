import { SupportPage } from "@/components/public/SupportPage";
import { getMessages } from "@/lib/i18n/messages";
import { pageMetadata } from "@/lib/i18n/metadata";

const { common, site, support } = getMessages("en");

export const metadata = pageMetadata("en", "/support", site, support.meta);

export default function Page() {
  return <SupportPage locale="en" common={common} t={support} />;
}
