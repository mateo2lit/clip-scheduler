// "Sign in with Clip Dash" for AI apps: the switch, the addresses and the lifetimes in one place.
// Everything here answers 404 (or behaves as before) until OAUTH_SIGN_IN=on. Turn it on only after
// supabase/migrations/20261228000001_ai_app_sign_in.sql has been run.
import { siteUrl } from "@/lib/apiV1/urls";

/** Read on every call, so a changed Vercel setting and the tests behave. */
export function signInEnabled(): boolean {
  return (process.env.OAUTH_SIGN_IN ?? "").trim().toLowerCase() === "on";
}

/** The one scope. What an app may do is the person's choice on our page, never something it asks for. */
export const SCOPE = "clipdash";

export const LIFETIMES = {
  requestMinutes: 20, // an opened permission page
  codeSeconds: 60,
  accessSeconds: 3600,
  refreshDays: 60, // after the last refresh
  connectionDays: 365, // then sign in again
  /** A repeat of the same refresh is honest within this time… */
  graceSeconds: 60,
  /** …or within this one, while nothing from the first answer was used (it never arrived). */
  lostAnswerHours: 24,
} as const;

/** Live connections per person and workspace, and how many of them one app may hold. */
export const MAX_CONNECTIONS = 10;
export const MAX_CONNECTIONS_PER_APP = 5;

/** RFC 8414: the issuer has no slash at the end. */
export const issuer = (): string => siteUrl();

/** The only thing our tokens are for: exactly the address people type into their AI app. */
export const resourceUrl = (): string => `${siteUrl()}/api/mcp`;

export const RESOURCE_METADATA_PATH = "/.well-known/oauth-protected-resource/api/mcp";

/**
 * The `resource` an app sent, as ours, or null when it names something else. Forgives only the case
 * of the host and one slash at the end. Missing means ours: the token route accepts that, because a code
 * is tied to the address it was asked for; /oauth/authorize refuses it first (authorize.ts).
 */
export function ownResource(sent: string | null | undefined): string | null {
  const ours = resourceUrl();
  if (sent === null || sent === undefined || sent === "") return ours;
  try {
    const u = new URL(sent);
    if (u.username || u.password || u.search || u.hash) return null;
    return `${u.origin}${u.pathname.replace(/\/$/, "")}` === new URL(ours).href ? ours : null;
  } catch {
    return null;
  }
}
