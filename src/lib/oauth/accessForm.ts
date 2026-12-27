// The choices for a connected app, on the permission page and in Settings: what is chosen at the start,
// what is still missing, and what is sent. The server checks everything again (src/lib/oauth/access.ts).
// Import-free apart from the consent version: client components use it.
import { AI_CONSENT_VERSION } from "./consentText";

export type AccessMode = "read" | "prepare" | "auto";
export type AccessAccount = { id: string; platform: string; display_name: string; available: boolean };
export type AccessForm = { mode: AccessMode; accountIds: string[]; consent: boolean; autoConsent: boolean };

/** Nothing is ticked for the person, except the account when there is no choice to make. */
export function newAccessForm(accounts: AccessAccount[]): AccessForm {
  return { mode: "prepare", accountIds: accounts.length === 1 && accounts[0].available ? [accounts[0].id] : [], consent: false, autoConsent: false };
}

/** The form for an existing connection. Accounts that are gone are left out, so saving never sends one back. */
export function formForConnection(c: { mode: AccessMode; account_ids: string[] }, accounts: AccessAccount[]): AccessForm {
  return { mode: c.mode, accountIds: c.account_ids.filter((id) => accounts.some((a) => a.id === id)), consent: false, autoConsent: false };
}

const RANK: Record<AccessMode, number> = { read: 0, prepare: 1, auto: 2 };
/** Changing a connection asks for the agreement again only when the app gets more than it had. */
export const givesMore = (before: { mode: AccessMode; account_ids: string[] }, form: AccessForm): boolean =>
  RANK[form.mode] > RANK[before.mode] || form.accountIds.some((id) => !before.account_ids.includes(id));

/** What the person still has to do before the button works, or null. `before`: the connection being changed. */
export function whatIsMissing(form: AccessForm, before?: { mode: AccessMode; account_ids: string[] }): string | null {
  if (form.accountIds.length === 0) return "Choose at least one account.";
  if (form.mode === "auto" && before?.mode !== "auto" && !form.autoConsent) return "Tick the box about posts going out without you.";
  if ((!before || givesMore(before, form)) && !form.consent) return "Tick the box to agree.";
  return null;
}

/** The choices as both routes take them. */
export const accessBody = (form: AccessForm) => ({
  mode: form.mode,
  account_ids: form.accountIds,
  ...(form.consent ? { consent: AI_CONSENT_VERSION } : {}),
  ...(form.mode === "auto" && form.autoConsent ? { auto_consent: true } : {}),
});

/** Where the browser may be sent after an answer: an https page, or an app on this computer. */
export const isReturnAddress = (url: unknown): url is string =>
  typeof url === "string" && /^(https:\/\/[^/\\\s]+\/|http:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d{1,5})?[/?])/.test(url);
