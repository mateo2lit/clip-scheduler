// All page text, by language. Import this from server code only (route files) and pass a page the
// text it needs: importing it in a "use client" file would send every language to the browser.
import type { Locale } from "../locales";
import { common as enCommon, type CommonMessages } from "./en/common";
import { home as enHome, type HomeMessages } from "./en/home";
import { platforms as enPlatforms, type PlatformsMessages } from "./en/platforms";
import { site as enSite, type SiteMessages } from "./en/site";
import { support as enSupport, type SupportMessages } from "./en/support";
import { common as esCommon } from "./es/common";
import { home as esHome } from "./es/home";
import { platforms as esPlatforms } from "./es/platforms";
import { site as esSite } from "./es/site";
import { support as esSupport } from "./es/support";

export type Messages = {
  common: CommonMessages;
  home: HomeMessages;
  platforms: PlatformsMessages;
  site: SiteMessages;
  support: SupportMessages;
};

const MESSAGES: Record<Locale, Messages> = {
  en: { common: enCommon, home: enHome, platforms: enPlatforms, site: enSite, support: enSupport },
  es: { common: esCommon, home: esHome, platforms: esPlatforms, site: esSite, support: esSupport },
};

export function getMessages(locale: Locale): Messages {
  return MESSAGES[locale];
}
