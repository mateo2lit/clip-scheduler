/**
 * The steps from sign-up to a first published post, sent to the Google Analytics tag that
 * src/app/layout.tsx already loads, so it shows where people stop.
 *
 * Never anything about a person: no emails, names, titles, links or ids. Only the details listed
 * below are sent, and only when they are a number or a short plain word.
 */
export type FunnelStep =
  | "sign_up_started" | "sign_up" | "in_app_browser"
  | "connect_started" | "connect_done" | "connect_failed" | "onboarding_look_around"
  | "checkout_started" | "trial_started"
  | "upload_started" | "upload_done" | "upload_failed"
  | "post_submitted" | "first_post_live" | "first_post_failed";

const DETAILS = ["method", "app", "platform", "reason", "plan", "period", "when", "first_post", "platform_count"] as const;
type Details = Partial<Record<(typeof DETAILS)[number], string | number | boolean>>;

/** The details that may be sent; anything else is left out. */
export function safeDetails(details: Record<string, unknown>): Record<string, string | number> {
  const out: Record<string, string | number> = {};
  for (const key of DETAILS) {
    const value = details[key];
    if (typeof value === "number" && Number.isFinite(value)) out[key] = value;
    else if (typeof value === "boolean") out[key] = value ? "yes" : "no";
    else if (typeof value === "string" && /^[A-Za-z][A-Za-z_-]{0,29}$/.test(value)) out[key] = value;
  }
  return out;
}

/** Records a step. Does nothing when the tag is blocked or not loaded, and never throws. */
export function track(step: FunnelStep, details: Details = {}): void {
  try {
    const gtag = (window as unknown as { gtag?: (...args: unknown[]) => void }).gtag;
    gtag?.("event", step, safeDetails(details));
  } catch {}
}
