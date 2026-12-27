// What an API key or AI app is told an account is called.
//
// Pinterest and LinkedIn do not allow what their API returns (the profile's own name among it) to
// be passed to a third party, and an AI app is one. For those platforms a caller gets the label the
// person typed on Clip Dash, or else a neutral name: "Pinterest account 1". Connecting an account
// stores the platform's own name in both `profile_name` and `label`, so only a label that differs
// from profile_name was typed. (A label typed before the rename route stopped overwriting
// profile_name looks the same as an untyped one: it stays neutral until the person renames again.)
//
// The website, its emails and the approval page show the real name (accountDisplayName).
import { PLATFORM_LABELS, accountDisplayName, type Platform } from "./schemas";

export const NEUTRAL_NAME_PLATFORMS: readonly Platform[] = ["pinterest", "linkedin"];

type NamedAccount = { id: string; provider: Platform; label: string | null; profile_name: string | null; created_at?: string | null };
export type ApiAccountName = { display_name: string; label: string | null };

const clean = (s: string | null) => (s ?? "").trim();

/** The label, only when the person typed it (see above). */
function typedLabel(a: NamedAccount): string | null {
  const label = clean(a.label);
  return label && label !== clean(a.profile_name) ? label : null;
}

/**
 * The name and label for each account, by id. Pass every account the person connected in the team,
 * not only the ones a key may use: the numbers follow the order they were connected in, so a key's
 * allow-list never changes them.
 */
export function apiAccountNames(accounts: readonly NamedAccount[]): Map<string, ApiAccountName> {
  const oldestFirst = [...accounts].sort((a, b) => {
    const x = a.created_at ?? "", y = b.created_at ?? "";
    return x < y ? -1 : x > y ? 1 : a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
  });
  const seen: Partial<Record<Platform, number>> = {};
  const names = new Map<string, ApiAccountName>();
  for (const a of oldestFirst) {
    const n = (seen[a.provider] = (seen[a.provider] ?? 0) + 1);
    if (!NEUTRAL_NAME_PLATFORMS.includes(a.provider)) {
      names.set(a.id, { display_name: accountDisplayName(a), label: a.label ?? null });
      continue;
    }
    const label = typedLabel(a);
    names.set(a.id, { display_name: label ?? `${PLATFORM_LABELS[a.provider]} account ${n}`, label });
  }
  return names;
}
