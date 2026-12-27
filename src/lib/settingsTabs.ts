/** Settings tabs and the links that open them. Import-free so it can be unit-tested. */

export const SETTINGS_TAB_IDS = [
  "account", "subscription", "connected", "team", "notifications", "defaults", "queue", "api", "danger",
] as const;

export type SettingsTab = (typeof SETTINGS_TAB_IDS)[number];

export function postSettingsHref(tab: "subscription" | "connected") {
  return tab === "connected" ? "/settings?tab=connected&from=post" : "/settings?tab=subscription";
}

const OPEN_POST = "clipdash:connecting-from-post";

// The provider returns to Settings without the original query string.
export function connectionFromPost(query: URLSearchParams, tab: Pick<Window, "sessionStorage">): boolean {
  const marked = query.get("tab") === "connected" && query.get("from") === "post";
  try {
    if (marked) tab.sessionStorage.setItem(OPEN_POST, "1");
    else if (query.get("connected") || query.get("error")) return tab.sessionStorage.getItem(OPEN_POST) === "1";
    else tab.sessionStorage.removeItem(OPEN_POST);
  } catch {
    // Storage may be blocked.
  }
  return marked;
}

export function clearPostConnection(tab: Pick<Window, "sessionStorage">) {
  try { tab.sessionStorage.removeItem(OPEN_POST); } catch {}
}

// Names used by older links and emails.
const ALIASES: Record<string, SettingsTab> = { connections: "connected", billing: "subscription" };

function toTab(name: string | null | undefined): SettingsTab | null {
  const id = (name ?? "").trim().toLowerCase();
  if ((SETTINGS_TAB_IDS as readonly string[]).includes(id)) return id as SettingsTab;
  return Object.prototype.hasOwnProperty.call(ALIASES, id) ? ALIASES[id] : null;
}

/**
 * The tab a Settings address opens, or null for the default. Without a tab in the address, a
 * return from connecting an account opens Connected Accounts and a return from checkout Subscription.
 */
export function settingsTabFor(query: { get(name: string): string | null }, hash = ""): SettingsTab | null {
  return (
    toTab(query.get("tab")) ??
    toTab(hash.replace(/^#/, "")) ??
    (query.get("checkout") || query.get("upgraded") ? "subscription" : null) ??
    (query.get("connected") || query.get("error") ? "connected" : null)
  );
}
