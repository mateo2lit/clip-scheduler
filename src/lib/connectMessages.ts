/** What to say when connecting a social account did not work. Import-free so it can be unit-tested. */

/** Marks a connect started during onboarding, so the way back leads there (set by the onboarding page). */
export const ONBOARDING_COOKIE = "clip-onboarding";

const CONNECT_ERRORS: Record<string, string> = {
  auth_denied: "Connection was canceled.",
  expired: "Connection timed out — the authorization window is 15 minutes. Please try again.",
  other_browser: "Finish connecting in the same browser you started in, at clipdash.org.",
  wrong_address: "Accounts can only be connected here, at clipdash.org. Press Connect again to continue.",
  invalid: "Something went wrong during authorization. Please try again.",
  no_team: "Account setup issue detected. Please log out and back in.",
  save_failed: "Failed to save your account. Please try again.",
  token_exchange: "Connection failed — the platform returned an error. Please try again.",
  no_youtube_channel: "No YouTube channel found on that Google account. Create a channel first, then reconnect.",
  no_refresh_token: "Google didn't return a refresh token. Revoke Clip Scheduler's access in your Google Account security settings, then reconnect.",
  no_pages: "No Facebook Pages found on that account. You need a Facebook Page to post — create one at facebook.com, then reconnect.",
  unknown: "Something went wrong. Please try again or contact support if it persists.",
};

/** The message for an error code a connect callback put in the address, or null when it is not one of ours. */
export function connectErrorMessage(code: string | null | undefined): string | null {
  return code && Object.prototype.hasOwnProperty.call(CONNECT_ERRORS, code) ? CONNECT_ERRORS[code] : null;
}

/**
 * Failed connects come back to Settings. One that was started during onboarding goes on to
 * onboarding instead, where the person was; null means stay in Settings.
 */
export function onboardingReturnPath(errorCode: string | null, cookies: string): string | null {
  const started = cookies.split(";").some((c) => c.trim() === `${ONBOARDING_COOKIE}=1`);
  return started && connectErrorMessage(errorCode) ? `/onboarding?error=${errorCode}` : null;
}
