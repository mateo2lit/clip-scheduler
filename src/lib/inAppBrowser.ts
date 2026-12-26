/**
 * Browsers inside other apps. Google refuses to sign people in there, so the sign-in page asks them
 * to open it in a normal browser. Import-free so it can be unit-tested with real user agents.
 *
 * Only names an app puts in its own user agent count. iPhone web pages saved to the home screen look
 * like an unnamed in-app browser, so a missing "Safari" says nothing here.
 */
const APPS: Array<[RegExp, string]> = [
  [/\bBarcelona \d/, "Threads"],
  [/\bInstagram \d/, "Instagram"],
  [/musical_ly|\bBytedanceWebview\b|\btrill_\d|\bTikTok[ /]\d/i, "TikTok"],
  [/\bFBAN\/Messenger|\bFB_IAB\/(MESSENGER|Orca)|\bMessengerForiOS\b/i, "Messenger"],
  [/\bFBAN\/|\bFBAV\/|\bFB_IAB\//, "Facebook"],
  [/\bSnapchat[ /]\d/, "Snapchat"],
  [/\bTwitter for (iPhone|iPad)|\bTwitterAndroid\b/, "X"],
  [/\bLinkedInApp\b/, "LinkedIn"],
  [/\[Pinterest\/(iOS|Android)\]|\bPinterest for (iOS|Android)\b/, "Pinterest"],
  [/\bMicroMessenger\//, "WeChat"],
  [/\bLine\/\d/, "LINE"],
];

export type InAppBrowser = {
  /** The app's name, or null when only "some app on Android" is known. */
  app: string | null;
  /** The browser to suggest. */
  openIn: "Safari" | "Chrome";
};

/** The app this page is open in, or null in a normal browser. */
export function inAppBrowser(userAgent: string | null | undefined): InAppBrowser | null {
  const ua = userAgent ?? "";
  const openIn = /iPhone|iPad|iPod/.test(ua) ? "Safari" : "Chrome";
  const app = APPS.find(([pattern]) => pattern.test(ua))?.[1];
  if (app) return { app, openIn };
  // Android marks every page inside an app with "wv". Chrome and the other browsers don't have it.
  return /Android[^)]*; ?wv\)/.test(ua) ? { app: null, openIn } : null;
}

/** The address to open elsewhere: this page, in the form that is showing, without old messages. */
export function linkToOpenElsewhere(href: string, mode: "login" | "signup"): string {
  const from = new URL(href);
  const to = new URL("/login", from.origin);
  if (mode === "signup") to.searchParams.set("mode", "signup");
  for (const key of ["redirect", "next", "invite"]) {
    const value = from.searchParams.get(key);
    if (value) to.searchParams.set(key, value);
  }
  return to.toString();
}
