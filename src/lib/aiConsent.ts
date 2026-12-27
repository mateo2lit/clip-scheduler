// What a person agrees to before an AI app or an API key may use their Clip Dash account. The one
// place this wording lives: the key form (Settings → AI & API) uses it, and the "Sign in with Clip
// Dash" screen should use it with the app's name.
//
// The box starts un-ticked. The server stores who agreed, when, and to which version
// (src/lib/services/aiConsent.ts). Change AI_CONSENT_VERSION whenever the text changes.
//
// Import-free: client components import it.

export const AI_CONSENT_VERSION = "2026-12-27";

/** `appName`: the connected app's own name; null for an API key, where Clip Dash can't know the app. */
export function aiConsentText(appName: string | null): string {
  const [who, starting] = appName ? [appName, appName] : ["the app that uses this key", "The app"];
  return `I allow ${who} to see the accounts I picked, my uploads and my posts, and to prepare posts for me. ${starting} handles this data under its own privacy policy. I can remove access at any time.`;
}
