// Client-side GA4 helpers. gtag itself is loaded in src/app/layout.tsx.
// Never pass email, names or other personal data as event params.

export const GA_MEASUREMENT_ID = process.env.NEXT_PUBLIC_GA_MEASUREMENT_ID || "G-JMCPTQSXGB";

export type AnalyticsParams = Record<string, string | number | boolean | undefined>;

declare global {
  interface Window {
    gtag?: (...args: unknown[]) => void;
    dataLayer?: unknown[];
  }
}

/** Sends a GA4 event. If gtag hasn't loaded yet, queues it on dataLayer the way gtag does. */
export function trackEvent(name: string, params?: AnalyticsParams): void {
  if (typeof window === "undefined") return;
  try {
    if (typeof window.gtag === "function") {
      window.gtag("event", name, params ?? {});
      return;
    }
    const dataLayer = (window.dataLayer = window.dataLayer || []);
    // gtag.js only treats `arguments` objects as commands, not plain arrays.
    (function queue(..._args: unknown[]) {
      dataLayer.push(arguments);
    })("event", name, params ?? {});
  } catch {
    // Analytics must never break the page.
  }
}

/**
 * Sends an event at most once per browser for `onceKey`. localStorage is shared by every account
 * that signs in on this browser, so the key must include the user or team id.
 */
export function trackOnce(onceKey: string, name: string, params?: AnalyticsParams): void {
  if (typeof window === "undefined") return;
  const storageKey = `ga_evt:${onceKey}`;
  try {
    if (window.localStorage.getItem(storageKey)) return;
    window.localStorage.setItem(storageKey, String(Date.now()));
  } catch {
    // Private mode or storage blocked: send anyway rather than never.
  }
  trackEvent(name, params);
}

/** GA client id from the `_ga` cookie: "GA1.1.123456789.1700000000" -> "123456789.1700000000". */
export function getGaClientId(): string | null {
  if (typeof document === "undefined") return null;
  try {
    const match = document.cookie.match(/(?:^|;\s*)_ga=([^;]+)/);
    if (!match) return null;
    const parts = decodeURIComponent(match[1]).split(".");
    if (parts.length < 4) return null;
    const clientId = `${parts[parts.length - 2]}.${parts[parts.length - 1]}`;
    return /^\d+\.\d+$/.test(clientId) ? clientId : null;
  } catch {
    return null;
  }
}
