// Plan prices in US dollars, as shown on the public pages. The amounts are the same in every
// language; only the way they are written differs.
import type { Locale } from "./i18n/locales";

export const PLAN_PRICES = {
  creator: { monthly: "9.99", yearlyPerMonth: "8.17", yearly: "98", yearlySavings: "22" },
  team: { monthly: "19.99", yearlyPerMonth: "16.58", yearly: "199", yearlySavings: "41" },
};

export const YEARLY_DISCOUNT_PERCENT = 17;

// Spelled out instead of using Intl, whose answers differ between browsers and the server. The spaces
// don't break, so an amount and its currency stay on one line.
const PRICE_STYLE: Record<Locale, { before: string; after: string; decimal: string }> = {
  en: { before: "$", after: "", decimal: "." },
  es: { before: "US$", after: "", decimal: "." },
  pt: { before: "US$\u00a0", after: "", decimal: "," },
  fr: { before: "", after: "\u00a0$US", decimal: "," },
  de: { before: "", after: "\u00a0$", decimal: "," },
};

/** "9.99" as people write it in a language: "$9.99", "US$9.99", "9,99 $". */
export function formatPrice(locale: Locale, amount: string): string {
  const { before, after, decimal } = PRICE_STYLE[locale];
  return before + amount.replace(".", decimal) + after;
}
