// What a person agrees to when they connect an AI app. The one place this wording lives. The box starts
// un-ticked, and the server stores who agreed, when, and to which version (oauth_connections.consent_version
// and an activity row): platforms such as Meta can ask for proof that the person directed this.
// Change AI_CONSENT_VERSION whenever the text changes. Import-free: client components import it.
export const AI_CONSENT_VERSION = "2026-12-27";

export function aiConsentText(appName: string): string {
  return `I allow ${appName} to see the accounts I picked, my uploads and my posts, and to prepare posts for me. ${appName} handles this data under its own privacy policy. I can remove access at any time.`;
}

/** The second box, only for "Auto-publish where allowed". */
export const AUTO_CONSENT_TEXT = "Posts can go out without me checking them first.";
