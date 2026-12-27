// The bar on English pages that offers the visitor's own language ("Ver en español"): who sees it, and
// its text. It only ever offers a link. Nobody is sent to another language automatically.
import { DEFAULT_LOCALE, isLocale, type Locale } from "./locales";

export const LANGUAGE_BAR_KEY = "clipdash:language-bar-dismissed";

/** Each written in the language it offers, so it is short and lives apart from the page text. */
export const LANGUAGE_OFFERS: Record<Exclude<Locale, typeof DEFAULT_LOCALE>, { text: string; action: string; dismiss: string }> = {
  es: { text: "Esta página también está en español.", action: "Ver en español", dismiss: "Cerrar este aviso" },
  pt: { text: "Esta página também está em português.", action: "Ver em português", dismiss: "Fechar este aviso" },
  fr: { text: "Cette page existe aussi en français.", action: "Voir en français", dismiss: "Fermer ce message" },
  de: { text: "Diese Seite gibt es auch auf Deutsch.", action: "Auf Deutsch ansehen", dismiss: "Hinweis schließen" },
};

export type OfferedLocale = keyof typeof LANGUAGE_OFFERS;

/**
 * The language to offer, or null. Only English pages offer one, only until it is dismissed, and only
 * when the browser lists that language before English. Languages we don't have are skipped.
 */
export function offeredLocale(q: { pageLocale: Locale; browserLanguages: readonly string[]; dismissed: boolean }): OfferedLocale | null {
  if (q.dismissed || q.pageLocale !== DEFAULT_LOCALE) return null;
  const first = q.browserLanguages.map((tag) => tag.toLowerCase().split("-")[0]).find(isLocale);
  return first && first !== DEFAULT_LOCALE ? first : null;
}

type BarStorage = Pick<Storage, "getItem" | "setItem">;
const browserStorage = (): BarStorage => window.localStorage;

/** Remembers that the visitor chose a language or closed the bar. Private windows can block storage. */
export function dismissLanguageBar(storage: () => BarStorage = browserStorage): void {
  try {
    storage().setItem(LANGUAGE_BAR_KEY, "1");
  } catch {
    // The bar still closes for this page view.
  }
}

export function languageBarDismissed(storage: () => BarStorage = browserStorage): boolean {
  try {
    return storage().getItem(LANGUAGE_BAR_KEY) !== null;
  } catch {
    return false;
  }
}
