/** Settings tabs and the links that open them. Import-free so it can be unit-tested. */

export const SETTINGS_TAB_IDS = [
  "account", "subscription", "connected", "team", "notifications", "defaults", "queue", "api", "danger",
] as const;

export type SettingsTab = (typeof SETTINGS_TAB_IDS)[number];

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
