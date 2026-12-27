// What a person agrees to when they connect an AI app: the same words and version as for an API key
// (src/lib/aiConsent.ts), with the app's name. The server stores who agreed, when, and to which version
// (oauth_connections.consent_version and an activity row). Import-free but for that file: client
// components import it.
import { aiConsentText as consentText } from "@/lib/aiConsent";

export { AI_CONSENT_VERSION } from "@/lib/aiConsent";

/** `appName`: null when we can't know the app (a program on the person's own computer). */
export const aiConsentText = (appName: string | null): string => consentText(appName, "this app");

/** The second box, only for "Auto-publish where allowed". */
export const AUTO_CONSENT_TEXT = "Posts can go out without me checking them first.";
