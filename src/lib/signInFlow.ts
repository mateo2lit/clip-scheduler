import { safeRedirectPath } from "./authLinks";

/** Where people answer team invites. */
export const INVITES_PATH = "/invites";

/** `/login?mode=signup` opens the sign-up form. Anything else opens the sign-in form. */
export function loginModeFromParams(q: { get(name: string): string | null }): "login" | "signup" {
  return q.get("mode") === "signup" ? "signup" : "login";
}

/** The page a /login link asks to continue to, or null. Same-site paths only. */
export function loginRedirectFromParams(q: { get(name: string): string | null }): string | null {
  const asked = safeRedirectPath(q.get("redirect")) ?? safeRedirectPath(q.get("next"));
  if (asked) return asked;
  // Links in invite emails that were already sent
  return q.get("invite") === "1" ? INVITES_PATH : null;
}

/** The address Google and the confirmation email send people back to. */
export function authCallbackUrl(origin: string, redirect: string | null): string {
  return `${origin}/auth/callback${redirect ? `?next=${encodeURIComponent(redirect)}` : ""}`;
}

/**
 * Where to go once signed in through a link or Google. New users go through onboarding, and
 * everyone else to the page they asked for. Unanswered team invites come first, unless an
 * existing user asked for a page; the invites page sends new users on to onboarding.
 */
export function afterSignInDestination(s: { next: string | null; isNew: boolean; pendingInvites: number }): string {
  if (s.next === "/reset-password") return s.next;
  if (s.isNew) {
    return s.pendingInvites > 0 || s.next === INVITES_PATH ? `${INVITES_PATH}?new=1` : "/onboarding";
  }
  return s.next ?? (s.pendingInvites > 0 ? INVITES_PATH : "/dashboard");
}
