// Which ad, link or site brought someone to Clip Dash. Import-free, for the browser and the server.
//
// The browser remembers it from the first visit until sign-up; the server saves it with the new
// workspace (src/lib/saveSignupSource.ts). The values come from anyone's URL, so both sides clean them.

export type SignupSource = {
  source: string | null;
  medium: string | null;
  campaign: string | null;
  content: string | null;
  term: string | null;
  /** The site that linked here: host name only. */
  referrer: string | null;
  /** The first page seen: path only. */
  landing: string | null;
};

export const NO_SOURCE: SignupSource = {
  source: null, medium: null, campaign: null, content: null, term: null, referrer: null, landing: null,
};

/** How long a visit counts, in the browser and for a new account. */
export const SOURCE_MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;

const STORAGE_KEY = "clipdash:signup-source";

/** Ad platforms' click ids. Only their presence is used: the value identifies a person. */
const CLICK_IDS = { fbclid: "facebook", gclid: "google", ttclid: "tiktok" };

/** Sites people pass through while signing in or paying; none of them sent the visitor. */
const NOT_REFERRERS = ["clipdash.org", "accounts.google.com", "supabase.co", "supabase.com", "stripe.com"];

/** Pages reached from our own emails and other services. Their links can hold a personal code. */
const NOT_LANDINGS = /^\/(auth|data-deletion)(\/|$)/;

function cleanTag(value: unknown): string | null {
  if (typeof value !== "string") return null;
  return value.toLowerCase().replace(/[^a-z0-9 ._+-]/g, "").trim().slice(0, 80).trim() || null;
}

function cleanHost(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const host = value.trim().toLowerCase();
  if (host.length > 120 || !/^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(host)) return null;
  return NOT_REFERRERS.some((own) => host === own || host.endsWith(`.${own}`)) ? null : host;
}

function cleanPath(value: unknown): string | null {
  if (typeof value !== "string" || !value.startsWith("/") || NOT_LANDINGS.test(value)) return null;
  return value.split(/[?#]/)[0].replace(/[^A-Za-z0-9/._~%-]/g, "").slice(0, 120);
}

/** A source with every field cleaned, or null when it says nothing about where someone came from. */
export function cleanSignupSource(raw: unknown): SignupSource | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const clean: SignupSource = {
    source: cleanTag(r.source),
    medium: cleanTag(r.medium),
    campaign: cleanTag(r.campaign),
    content: cleanTag(r.content),
    term: cleanTag(r.term),
    referrer: cleanHost(r.referrer),
    landing: cleanPath(r.landing),
  };
  const { landing, ...origin } = clean;
  return Object.values(origin).some(Boolean) ? clean : null;
}

/** The external host behind `document.referrer`, or null. */
function referrerHost(referrer: string, ownHost: string): string | null {
  try {
    const host = new URL(referrer).hostname;
    return host === ownHost ? null : host;
  } catch {
    return null; // empty: typed in, or the other site hides it
  }
}

/** What one page load says. `tagged` = it came through a link marked with utm_source or a click id. */
export function sourceOfVisit(visit: { search: string; pathname: string; hostname: string; referrer: string }): {
  tagged: boolean;
  source: SignupSource | null;
} {
  if (NOT_LANDINGS.test(visit.pathname)) return { tagged: false, source: null };
  const params = new URLSearchParams(visit.search);
  const clickId = Object.entries(CLICK_IDS).find(([name]) => params.has(name));
  const source = cleanTag(params.get("utm_source")) ?? clickId?.[1] ?? null;
  return {
    tagged: source !== null,
    source: cleanSignupSource({
      source,
      medium: params.get("utm_medium"),
      campaign: params.get("utm_campaign"),
      content: params.get("utm_content"),
      term: params.get("utm_term"),
      referrer: referrerHost(visit.referrer, visit.hostname),
      landing: visit.pathname,
    }),
  };
}

/** Browser only: the remembered source, or null when there is none, it is too old, or storage is blocked. */
export function readSignupSource(): SignupSource | null {
  try {
    if (window.localStorage.getItem("clipdash:analytics") !== "yes") return null;
    const text = window.localStorage.getItem(STORAGE_KEY);
    if (!text) return null;
    const saved = JSON.parse(text);
    const fresh = Math.abs(Date.now() - Date.parse(saved?.saved_at)) < SOURCE_MAX_AGE_MS;
    const source = fresh ? cleanSignupSource(saved) : null;
    if (!source) window.localStorage.removeItem(STORAGE_KEY);
    return source;
  } catch {
    return null;
  }
}

/**
 * Browser only, once per page load. A tagged link replaces what is remembered. Any other visit is
 * remembered only when it came from another site and nothing is remembered yet.
 */
export function rememberSignupSource(): void {
  try {
    if (window.localStorage.getItem("clipdash:analytics") !== "yes") return;
    const { search, pathname, hostname } = window.location;
    const { tagged, source } = sourceOfVisit({ search, pathname, hostname, referrer: window.document.referrer });
    const remembered = readSignupSource(); // also clears one that is too old
    if (!source || (!tagged && (remembered || !source.referrer))) return;
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify({ ...source, saved_at: new Date().toISOString() }));
  } catch {
    // Blocked or full storage: the sign-up is saved without a source.
  }
}

/** An explicit false prevents email confirmation from restoring old campaign data. */
export function signupAttribution() {
  let allowed=false;
  try { allowed=window.localStorage.getItem("clipdash:analytics")==="yes"; } catch {}
  return { analytics_consent:allowed, signup_source:allowed?readSignupSource():null };
}
