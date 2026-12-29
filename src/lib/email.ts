import { Resend } from "resend";
import { humanizePostError } from "./postErrorMessages";
import type { TrialEmailDetails } from "./trialEmails";

const resend = process.env.RESEND_API_KEY
  ? new Resend(process.env.RESEND_API_KEY)
  : null;

const FROM_EMAIL = process.env.EMAIL_FROM || "notifications@clipdash.org";
const APP_URL = (process.env.NEXT_PUBLIC_APP_URL || "https://clipdash.org").replace(/\/+$/, "");
const BRAND_NAME = "ClipDash";

function providerLabel(provider: string) {
  const labels: Record<string, string> = {
    youtube: "YouTube",
    tiktok: "TikTok",
    instagram: "Instagram",
    facebook: "Facebook",
    linkedin: "LinkedIn",
    threads: "Threads",
    bluesky: "Bluesky",
    x: "X",
    pinterest: "Pinterest",
  };
  return labels[String(provider || "").toLowerCase()] || provider;
}

function listLabels(results: Array<{ platform: string }>) {
  return results.map((r) => providerLabel(r.platform)).join(", ");
}

function appUrl(path: string) {
  const cleanPath = path.startsWith("/") ? path : `/${path}`;
  return `${APP_URL}${cleanPath}`;
}

function escapeHtml(input: string) {
  return String(input)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/\"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function truncate(input: string, max = 280) {
  const value = String(input || "").trim();
  if (value.length <= max) return value;
  return `${value.slice(0, max - 1)}...`;
}

function humanList(values: string[]) {
  const items = values.filter(Boolean);
  if (items.length <= 1) return items[0] || "";
  if (items.length === 2) return `${items[0]} and ${items[1]}`;
  return `${items.slice(0, -1).join(", ")}, and ${items[items.length - 1]}`;
}

type EmailTheme = "success" | "warning" | "danger" | "neutral";

function themeColors(theme: EmailTheme) {
  switch (theme) {
    case "success":
      return { accent: "#34d399", badgeBg: "rgba(16,185,129,0.16)", badgeText: "#6ee7b7", badgeBorder: "rgba(16,185,129,0.35)" };
    case "warning":
      return { accent: "#fbbf24", badgeBg: "rgba(245,158,11,0.16)", badgeText: "#fcd34d", badgeBorder: "rgba(245,158,11,0.35)" };
    case "danger":
      return { accent: "#f87171", badgeBg: "rgba(248,113,113,0.16)", badgeText: "#fca5a5", badgeBorder: "rgba(248,113,113,0.35)" };
    default:
      return { accent: "#60a5fa", badgeBg: "rgba(96,165,250,0.16)", badgeText: "#93c5fd", badgeBorder: "rgba(96,165,250,0.35)" };
  }
}

type RenderEmailArgs = {
  preview: string;
  theme: EmailTheme;
  heading: string;
  bodyHtml: string;
  primaryCtaLabel?: string;
  primaryCtaUrl?: string;
  secondaryCtaLabel?: string;
  secondaryCtaUrl?: string;
  footerNote?: string;
};

function renderEmail(args: RenderEmailArgs) {
  const colors = themeColors(args.theme);
  const footerNote = args.footerNote || "You are receiving this because email notifications are enabled in your settings.";
  const pageBg = "#050505";
  const cardBg = "#0b0b10";
  const cardBorder = "rgba(255,255,255,0.12)";
  const titleColor = "#f8fafc";
  const textColor = "#cbd5e1";
  const mutedColor = "#94a3b8";
  const buttonBg = "#ffffff";
  const buttonText = "#050505";

  const html = `
  <!doctype html>
  <html>
    <body style="margin:0;padding:0;background:${pageBg};">
      <span style="display:none!important;visibility:hidden;opacity:0;color:transparent;height:0;width:0;overflow:hidden;">${escapeHtml(args.preview)}</span>
      <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="background:${pageBg};padding:24px 12px;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;">
        <tr>
          <td align="center">
            <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="max-width:620px;">
              <tr>
                <td style="padding:0 0 14px 4px;color:${mutedColor};font-size:13px;font-weight:600;letter-spacing:.2px;">${BRAND_NAME}</td>
              </tr>
              <tr>
                <td style="background:
                  radial-gradient(460px circle at 10% -10%, rgba(59,130,246,0.14), rgba(59,130,246,0) 55%),
                  radial-gradient(420px circle at 90% -20%, rgba(168,85,247,0.14), rgba(168,85,247,0) 56%),
                  radial-gradient(340px circle at 50% 120%, rgba(236,72,153,0.10), rgba(236,72,153,0) 58%),
                  ${cardBg};
                  border:1px solid ${cardBorder};border-radius:14px;padding:26px;">
                  <div style="display:inline-block;background:${colors.badgeBg};border:1px solid ${colors.badgeBorder};color:${colors.badgeText};font-size:12px;font-weight:700;line-height:1;padding:8px 10px;border-radius:999px;">Notification</div>
                  <h1 style="margin:14px 0 10px 0;font-size:24px;line-height:1.25;color:${titleColor};">${escapeHtml(args.heading)}</h1>
                  <div style="color:${textColor};font-size:15px;line-height:1.65;">${args.bodyHtml}</div>

                  ${args.primaryCtaLabel && args.primaryCtaUrl ? `
                    <div style="margin-top:22px;">
                      <a href="${args.primaryCtaUrl}" style="display:inline-block;background:${buttonBg};color:${buttonText};text-decoration:none;font-size:14px;font-weight:700;padding:11px 18px;border-radius:999px;">${escapeHtml(args.primaryCtaLabel)}</a>
                    </div>
                  ` : ""}

                  ${args.secondaryCtaLabel && args.secondaryCtaUrl ? `
                    <div style="margin-top:12px;">
                      <a href="${args.secondaryCtaUrl}" style="display:inline-block;color:${mutedColor};text-decoration:none;font-size:13px;font-weight:600;">${escapeHtml(args.secondaryCtaLabel)}</a>
                    </div>
                  ` : ""}

                  <div style="margin-top:22px;padding-top:16px;border-top:1px solid rgba(255,255,255,0.1);color:${mutedColor};font-size:12px;line-height:1.6;">
                    ${escapeHtml(footerNote)}<br/>
                    ${BRAND_NAME} - <a href="${appUrl("/settings?tab=notifications")}" style="color:${textColor};text-decoration:underline;">Manage notification settings</a>
                  </div>
                </td>
              </tr>
            </table>
          </td>
        </tr>
      </table>
    </body>
  </html>`;

  const text = [
    args.heading,
    "",
    args.preview,
    "",
    `Open ${BRAND_NAME}: ${args.primaryCtaUrl || appUrl("/dashboard")}`,
    args.secondaryCtaUrl ? `More: ${args.secondaryCtaUrl}` : "",
    "",
    `${BRAND_NAME} settings: ${appUrl("/settings?tab=notifications")}`,
  ]
    .filter(Boolean)
    .join("\n");

  return { html, text };
}

/** Error text for the logs, with any email address taken out. */
function loggable(e: any): string {
  const text = [e?.name, e?.message ?? (typeof e === "string" ? e : "")].filter(Boolean).join(": ");
  return (text || "unknown error").replace(/[^\s@<>"'(),:;]+@[^\s@<>"'(),:;]+/g, "[address]");
}

let warnedNoKey = false;
/** False when no email can be sent from here. Says so in the logs once. */
function canSend(): boolean {
  if (resend) return true;
  if (!warnedNoKey) console.warn("RESEND_API_KEY is not set: no emails will be sent.");
  warnedNoKey = true;
  return false;
}

/**
 * True only when Resend accepted the email. Resend reports a refusal in `error` instead of
 * throwing, so it is checked and logged here, without the recipient. Resend sends an email with the
 * same `idempotencyKey` only once in 24 hours.
 */
async function sendEmail(to: string, subject: string, rendered: { html: string; text: string }, idempotencyKey?: string): Promise<boolean> {
  if (!resend) return false;
  const send = () =>
    resend.emails.send({
      from: FROM_EMAIL,
      to,
      subject,
      html: rendered.html,
      text: rendered.text,
    }, idempotencyKey ? { idempotencyKey } : undefined);

  let { error } = await send();
  if (error?.name === "rate_limit_exceeded") {
    await new Promise((resolve) => setTimeout(resolve, 1000));
    ({ error } = await send());
  }
  if (error) {
    console.error(`Email not sent ("${loggable(subject)}"):`, loggable(error));
    return false;
  }
  return true;
}

function renderTrialEmail(d: TrialEmailDetails, ending: boolean) {
  const subject = ending ? `Your free trial ends on ${d.chargeDate}` : "Your free trial has started";
  const amount = d.amount ? `${d.amount}${d.hasDiscount ? " (less your discount)" : ""}` : "Your plan's price";
  const date = `${d.chargeDate} at ${d.chargeTime}`;
  const renewal = `Your plan renews every ${d.every} until you\u00a0cancel.`;
  const intro = ending ? "will renew automatically." : "is on a free trial. You haven't been charged.";
  const cancel = "Cancel in Settings before then and you won't be charged.";
  const preview = `Your first charge${d.amount ? ` of ${amount}` : ""} is on ${date}. ${cancel}`;
  const manage = "See or cancel your plan";
  const planUrl = appUrl("/settings?tab=subscription");
  const button = ending ? manage : "Post your first video";
  const href = ending ? planUrl : appUrl("/uploads");
  const footer = "You're receiving this because you started a free\u00a0trial.";

  const html = `<!doctype html>
  <html lang="en">
    <head>
      <meta name="viewport" content="width=device-width, initial-scale=1" />
      <style>@media only screen and (max-width:480px){.trial-card{padding:20px!important}}</style>
    </head>
    <body style="margin:0;background:#050505;">
      <div style="display:none;max-height:0;overflow:hidden;">${escapeHtml(preview)}</div>
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" bgcolor="#050505" style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;">
        <tr><td align="center" style="padding:24px 12px;">
          <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:620px;">
            <tr><td class="trial-card" bgcolor="#0d0d0f" style="border:1px solid #262629;border-radius:24px;padding:24px;color:#e2e8f0;font-size:16px;line-height:24px;">
              <div style="font-size:18px;font-weight:700;color:#fff;">${BRAND_NAME}</div>
              <div style="margin-top:8px;width:56px;height:3px;font-size:0;line-height:3px;background-color:#60a5fa;background-image:linear-gradient(90deg,#60a5fa,#c084fc);">&nbsp;</div>
              <h1 style="margin:24px 0 8px;font-size:24px;line-height:30px;color:#fff;">${escapeHtml(subject)}</h1>
              <p style="margin:0;">Your <strong>${escapeHtml(d.planName)}</strong> plan ${intro}</p>
              <div style="margin:24px 0;padding-left:16px;border-left:3px solid #60a5fa;">
                <div style="color:#cbd5e1;">First charge</div>
                <div style="font-weight:700;color:#fff;">${escapeHtml(amount)}</div>
                <div>${escapeHtml(date)}</div>
                <div>${escapeHtml(renewal)}</div>
              </div>
              <p style="margin:0 0 24px;">${escapeHtml(cancel)}</p>
              <a href="${href}" style="display:inline-block;background:#fff;color:#050505;border-radius:24px;padding:0 20px;font-size:16px;font-weight:600;line-height:44px;text-decoration:none;">${button}</a>
              ${ending ? "" : `<div style="margin-top:8px;"><a href="${planUrl}" style="display:inline-block;line-height:44px;font-size:14px;color:#e2e8f0;text-decoration:underline;">${manage}</a></div>`}
              <p style="margin:24px 0 0;padding-top:16px;border-top:1px solid #262629;color:#a8b2c1;font-size:14px;line-height:20px;">${footer}</p>
            </td></tr>
          </table>
        </td></tr>
      </table>
    </body>
  </html>`;
  const text = [
    BRAND_NAME, subject, "", `Your ${d.planName} plan ${intro}`, "",
    "First charge", amount, date, renewal, "", cancel, "", button, href,
    ...(ending ? [] : ["", manage, planUrl]), "", footer,
  ].join("\n");
  return { subject, html, text };
}

export async function sendTrialStartedEmail(to: string, details: TrialEmailDetails): Promise<boolean> {
  if (!canSend()) return false;
  const rendered = renderTrialEmail(details, false);
  return sendEmail(to, rendered.subject, rendered, details.idempotencyKey);
}

export async function sendTrialEndingEmail(to: string, details: TrialEmailDetails): Promise<boolean> {
  if (!canSend()) return false;
  const rendered = renderTrialEmail(details, true);
  return sendEmail(to, rendered.subject, rendered, details.idempotencyKey);
}

export async function sendPostSuccessEmail(
  to: string,
  postTitle: string,
  platforms: string[]
): Promise<boolean> {
  if (!canSend()) return false;

  const platformNames = platforms.map(providerLabel);
  const platformText = humanList(platformNames);
  const safeTitle = escapeHtml(postTitle || "Untitled");

  try {
    const rendered = renderEmail({
      preview: `Your post \"${truncate(postTitle || "Untitled", 70)}\" was published to ${platformText}.`,
      theme: "success",
      heading: "Your post is live",
      bodyHtml: `
        <p style="margin:0 0 12px 0;">Great news. <strong>${safeTitle}</strong> was published to <strong>${escapeHtml(platformText)}</strong>.</p>
        <p style="margin:0;">ClipDash handled publishing automatically, so your schedule stayed on track without manual posting.</p>
      `,
      primaryCtaLabel: "View published posts",
      primaryCtaUrl: appUrl("/posted"),
      secondaryCtaLabel: "Create your next upload",
      secondaryCtaUrl: appUrl("/upload"),
      footerNote: "Tip: Keep a weekly queue loaded so you can publish consistently even on busy days.",
    });

    return await sendEmail(to, "Your post is live", rendered);
  } catch (e) {
    console.error("Failed to send success email:", loggable(e));
    return false;
  }
}

export async function sendPostFailedEmail(
  to: string,
  postTitle: string,
  platform: string,
  error: string
): Promise<boolean> {
  if (!canSend()) return false;

  const platformName = providerLabel(platform);
  const safeTitle = escapeHtml(postTitle || "Untitled");
  const safeError = escapeHtml(truncate(humanizePostError(platform, error), 600));

  try {
    const rendered = renderEmail({
      preview: `${platformName} could not publish \"${truncate(postTitle || "Untitled", 60)}\".`,
      theme: "danger",
      heading: "A post failed to publish",
      bodyHtml: `
        <p style="margin:0 0 12px 0;">We could not publish <strong>${safeTitle}</strong> to <strong>${escapeHtml(platformName)}</strong>.</p>
        <div style="margin:0 0 12px 0;padding:10px 12px;border:1px solid rgba(248,113,113,0.35);background:rgba(248,113,113,0.12);border-radius:10px;color:#fecaca;font-size:13px;line-height:1.55;">
          <strong>Reason:</strong> ${safeError}
        </div>
        <p style="margin:0;">Open Scheduled posts to retry or edit the post. If this keeps happening, reconnect the platform in Settings.</p>
      `,
      primaryCtaLabel: "Open scheduled posts",
      primaryCtaUrl: appUrl("/scheduled"),
      secondaryCtaLabel: "Reconnect accounts in Settings",
      secondaryCtaUrl: appUrl("/settings?tab=connected"),
      footerNote: "Reliable publishing depends on active platform authorization and policy-compliant video settings.",
    });

    return await sendEmail(to, "Post upload failed", rendered);
  } catch (e) {
    console.error("Failed to send failure email:", loggable(e));
    return false;
  }
}

export async function sendGroupSummaryEmail(
  to: string,
  postTitle: string,
  results: Array<{ platform: string; ok: boolean; error?: string }>,
  // Set after a retry: the group's other platforms, finished in an earlier run. `results` is
  // then only what was retried, and the email reads as a retry instead of a fresh publish.
  earlier: Array<{ platform: string; ok: boolean; error?: string }> = []
): Promise<boolean> {
  if (!canSend()) return false;

  const failed = results.filter((r) => !r.ok);
  const succeeded = results.filter((r) => r.ok);
  const anyFailed = failed.length > 0;
  const isRetry = earlier.length > 0;
  const subject = isRetry
    ? anyFailed
      ? `Retry failed: ${listLabels(failed)}`
      : `Retry went through: ${listLabels(succeeded)} published`
    : anyFailed
    ? "Post summary: some platforms failed"
    : "Post summary: all platforms succeeded";

  const rows = results
    .map((r) => {
      const statusColor = r.ok ? "#6ee7b7" : "#fca5a5";
      const statusBg = r.ok ? "rgba(16,185,129,0.16)" : "rgba(248,113,113,0.16)";
      const statusBorder = r.ok ? "rgba(16,185,129,0.35)" : "rgba(248,113,113,0.35)";
      const statusText = r.ok ? "Published" : "Failed";
      const details = r.ok ? "" : `<div style=\"margin-top:4px;color:#fecaca;font-size:12px;\">${escapeHtml(truncate(humanizePostError(r.platform, r.error), 180))}</div>`;

      return `
        <tr>
          <td style="padding:10px 0;border-bottom:1px solid rgba(255,255,255,0.1);">
            <div style="font-size:14px;color:#f8fafc;font-weight:600;">${escapeHtml(providerLabel(r.platform))}</div>
            <div style="display:inline-block;margin-top:6px;background:${statusBg};border:1px solid ${statusBorder};color:${statusColor};font-size:11px;font-weight:700;border-radius:999px;padding:6px 9px;">${statusText}</div>
            ${details}
          </td>
        </tr>`;
    })
    .join("");

  const safeTitle = escapeHtml(postTitle || "Untitled");
  const shortTitle = truncate(postTitle || "Untitled", 60);
  const alreadyLive = earlier.filter((r) => r.ok);
  const stillFailed = earlier.filter((r) => !r.ok);

  const retryNotes = [
    alreadyLive.length
      ? `Already live from the first run, and not posted again: ${escapeHtml(listLabels(alreadyLive))}.`
      : "",
    stillFailed.length
      ? `Still failed from the first try: ${escapeHtml(listLabels(stillFailed))}. You can retry ${stillFailed.length === 1 ? "it" : "them"} from Scheduled.`
      : "",
  ]
    .filter(Boolean)
    .map((line) => `<p style="margin:12px 0 0 0;">${line}</p>`)
    .join("");

  try {
    const rendered = renderEmail({
      preview: isRetry
        ? anyFailed
          ? `Your retry didn't go through on ${listLabels(failed)} for \"${shortTitle}\".`
          : `${listLabels(succeeded)} published on retry for \"${shortTitle}\". The other ${alreadyLive.length} platform(s) were already live.`
        : anyFailed
          ? `${failed.length} platform(s) failed for \"${shortTitle}\".`
          : `All ${succeeded.length} platforms succeeded for \"${shortTitle}\".`,
      theme: anyFailed ? "warning" : "success",
      heading: isRetry
        ? anyFailed ? "Your retry didn't go through" : "Your retry went through"
        : anyFailed ? "Publishing finished with issues" : "Publishing finished successfully",
      bodyHtml: isRetry
        ? `
        <p style="margin:0 0 12px 0;">Your retry of <strong>${safeTitle}</strong> ${anyFailed ? "finished with issues" : "went through"}:</p>
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">${rows}</table>
        ${retryNotes}
      `
        : `
        <p style="margin:0 0 12px 0;">Final results for <strong>${safeTitle}</strong>:</p>
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">${rows}</table>
        <p style="margin:12px 0 0 0;">${anyFailed
          ? `Published on ${succeeded.length} platform(s), failed on ${failed.length}.`
          : `Published on all ${succeeded.length} selected platform(s).`}</p>
      `,
      primaryCtaLabel: anyFailed ? "Fix failed platforms" : "View published posts",
      primaryCtaUrl: anyFailed ? appUrl("/scheduled") : appUrl("/posted"),
      secondaryCtaLabel: "Open dashboard",
      secondaryCtaUrl: appUrl("/dashboard"),
      footerNote: "Grouped summaries help your team quickly spot issues without digging through each post.",
    });

    return await sendEmail(to, subject, rendered);
  } catch (e) {
    console.error("Failed to send group summary email:", loggable(e));
    return false;
  }
}

export async function sendTeamInviteEmail(
  to: string,
  inviterName: string,
  teamName: string
): Promise<boolean> {
  if (!canSend()) return false;

  const safeInviter = escapeHtml(inviterName || "A teammate");
  const safeTeam = escapeHtml(teamName || "your team");

  try {
    const rendered = renderEmail({
      preview: `${inviterName} invited you to join ${teamName} on ${BRAND_NAME}.`,
      theme: "neutral",
      heading: "You have been invited",
      bodyHtml: `
        <p style="margin:0 0 12px 0;"><strong>${safeInviter}</strong> invited you to join <strong>${safeTeam}</strong> on ${BRAND_NAME}.</p>
        <p style="margin:0 0 12px 0;">You join only when you accept. Sign in or create an account with this email address, then accept the invite on the Invites page.</p>
        <p style="margin:0;">After that you can schedule and publish posts together in one shared workspace.</p>
      `,
      primaryCtaLabel: "See the invitation",
      primaryCtaUrl: appUrl("/invites"),
      secondaryCtaLabel: "Learn more about ClipDash",
      secondaryCtaUrl: APP_URL,
      footerNote: "If this invite was not expected, you can safely ignore this email.",
    });

    return await sendEmail(to, `${inviterName} invited you to join ${teamName} on ClipDash`, rendered);
  } catch (e) {
    console.error("Failed to send team invite email:", loggable(e));
    return false;
  }
}

export async function sendSupportTicketUserEmail(
  to: string,
  subject: string,
  ticketId: string
): Promise<boolean> {
  if (!canSend()) return false;

  const safeSubject = escapeHtml(subject || "your issue");

  try {
    const rendered = renderEmail({
      preview: `We received your support ticket about "${truncate(subject || "your issue", 70)}".`,
      theme: "neutral",
      heading: "Support ticket received",
      bodyHtml: `
        <p style="margin:0 0 12px 0;">Thanks for reaching out. We received your ticket about <strong>${safeSubject}</strong>.</p>
        <p style="margin:0;">We'll get back to you soon.</p>
      `,
      primaryCtaLabel: "View your tickets",
      primaryCtaUrl: appUrl("/support?tab=tickets"),
      footerNote: "You are receiving this because you submitted a support ticket.",
    });

    return await sendEmail(to, `Support ticket received — ${subject}`, rendered);
  } catch (e) {
    console.error("Failed to send support ticket user email:", loggable(e));
    return false;
  }
}

export async function sendSupportTicketAdminEmail(
  ticketSubject: string,
  description: string,
  type: string,
  userEmail: string,
  ticketId: string
): Promise<boolean> {
  if (!process.env.SUPPORT_EMAIL) {
    console.warn("SUPPORT_EMAIL is not set: support emails are not sent.");
    return false;
  }
  if (!canSend()) return false;

  const typeLabels: Record<string, string> = {
    bug: "Bug Report",
    question: "Question",
    billing: "Billing",
    feature: "Feature Request",
  };
  const typeLabel = typeLabels[type] || type;
  const safeSubject = escapeHtml(ticketSubject || "(no subject)");
  const safeEmail = escapeHtml(userEmail || "");
  const safeDescription = escapeHtml(description || "").replace(/\n/g, "<br/>");
  const replyUrl = `mailto:${userEmail}?subject=${encodeURIComponent("Re: " + ticketSubject)}`;

  try {
    const rendered = renderEmail({
      preview: `New ${typeLabel} ticket from ${userEmail}: "${truncate(ticketSubject || "", 60)}"`,
      theme: "warning",
      heading: "New support ticket",
      bodyHtml: `
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin-bottom:12px;">
          <tr><td style="padding:6px 0;border-bottom:1px solid rgba(255,255,255,0.08);color:#94a3b8;font-size:13px;width:80px;">From</td><td style="padding:6px 0 6px 12px;border-bottom:1px solid rgba(255,255,255,0.08);color:#f8fafc;font-size:13px;">${safeEmail}</td></tr>
          <tr><td style="padding:6px 0;border-bottom:1px solid rgba(255,255,255,0.08);color:#94a3b8;font-size:13px;">Type</td><td style="padding:6px 0 6px 12px;border-bottom:1px solid rgba(255,255,255,0.08);color:#f8fafc;font-size:13px;">${escapeHtml(typeLabel)}</td></tr>
          <tr><td style="padding:6px 0;color:#94a3b8;font-size:13px;">Subject</td><td style="padding:6px 0 6px 12px;color:#f8fafc;font-size:13px;">${safeSubject}</td></tr>
        </table>
        <div style="padding:10px 12px;border:1px solid rgba(255,255,255,0.1);background:rgba(255,255,255,0.04);border-radius:8px;color:#cbd5e1;font-size:13px;line-height:1.6;white-space:pre-wrap;">${safeDescription}</div>
      `,
      // A plain link: the inbox page asks for the admin secret itself, so it never travels by email.
      primaryCtaLabel: "Open support tickets",
      primaryCtaUrl: appUrl("/admin/support"),
      secondaryCtaLabel: `Reply via email to ${userEmail}`,
      secondaryCtaUrl: replyUrl,
      footerNote: "This notification was sent to the support inbox.",
    });

    return await sendEmail(process.env.SUPPORT_EMAIL, `[Support] ${typeLabel} — ${ticketSubject}`, rendered);
  } catch (e) {
    console.error("Failed to send support ticket admin email:", loggable(e));
    return false;
  }
}

export async function sendStuckPostsAlertEmail(stuckCount: number, oldestMinutes: number): Promise<boolean> {
  if (!process.env.SUPPORT_EMAIL) {
    console.warn("SUPPORT_EMAIL is not set: support emails are not sent.");
    return false;
  }
  if (!canSend()) return false;

  const oldest = oldestMinutes >= 120 ? `${Math.floor(oldestMinutes / 60)} hours` : `${oldestMinutes} minutes`;
  const posts = stuckCount === 1 ? "1 post is" : `${stuckCount} posts are`;
  const code = (s: string) =>
    `<code style="background:rgba(255,255,255,0.08);padding:1px 5px;border-radius:4px;font-size:12px;">${escapeHtml(s)}</code>`;

  try {
    const rendered = renderEmail({
      preview: `${posts} past due and still waiting. The oldest is ${oldest} late.`,
      theme: "warning",
      heading: "Posts aren't going out",
      bodyHtml: `
        <p style="margin:0 0 12px 0;">${posts} still <strong>scheduled</strong> 15+ minutes after their time, across all teams. The oldest is <strong>${oldest}</strong> late. The worker isn't picking them up, and no error has been saved.</p>
        <p style="margin:0 0 6px 0;">Check, in the Supabase SQL Editor:</p>
        <ol style="margin:0 0 12px 18px;padding:0;">
          <li style="margin-bottom:6px;">What the worker answered: ${code("select status_code, left(content::text, 200), created from net._http_response order by created desc limit 5;")} A 500 saying "Unauthorized worker request" means WORKER_SECRET in Vercel and the Vault differ (watch for a stray space). Fix it, then redeploy.</li>
          <li style="margin-bottom:6px;">That the every-minute job exists and is active: ${code("select jobname, schedule, active from cron.job;")}</li>
          <li>Vercel: is the latest Production deployment Ready?</li>
        </ol>
        <p style="margin:0;">While posts stay stuck you'll get this at most every 6 hours.</p>
      `,
      footerNote: "This alert was sent to the support inbox by /api/health/stuck-posts.",
    });

    return await sendEmail(process.env.SUPPORT_EMAIL, `[Alert] ${posts} stuck, the post worker isn't running`, rendered);
  } catch (e) {
    console.error("Failed to send stuck posts alert email:", loggable(e));
    return false;
  }
}

export type NightlyJobReport = {
  /** As in docs/supabase-cron.sql, e.g. "refresh-tokens". */
  job: string;
  /** One plain sentence. Never a raw error: those can carry tokens. */
  problem: string;
  /** Per platform: how many accounts were tried and how many failed. */
  platforms?: Array<{ provider: string; tried: number; failed: number }>;
};

/** Tells the support inbox that a nightly job failed. Counts and platform names only. */
export async function sendNightlyJobAlertEmail({ job, problem, platforms = [] }: NightlyJobReport): Promise<boolean> {
  if (!process.env.SUPPORT_EMAIL) {
    console.warn("SUPPORT_EMAIL is not set: support emails are not sent.");
    return false;
  }
  if (!canSend()) return false;

  const rows = platforms
    .filter((p) => p.failed > 0)
    .map((p) => `<li style="margin-bottom:6px;">${escapeHtml(providerLabel(p.provider))}: ${p.failed} of ${p.tried} failed</li>`)
    .join("");

  try {
    const rendered = renderEmail({
      preview: `The nightly job ${job} failed. ${problem}`,
      theme: "warning",
      heading: "A nightly job failed",
      bodyHtml: `
        <p style="margin:0 0 12px 0;">The nightly job <strong>${escapeHtml(job)}</strong> failed. ${escapeHtml(problem)}</p>
        ${rows ? `<ul style="margin:0 0 12px 18px;padding:0;">${rows}</ul>` : ""}
        <p style="margin:0;">Details are in the Vercel logs: search for <strong>${escapeHtml(job)}</strong>. You'll get this at most once a day for each job.</p>
      `,
      footerNote: `This alert was sent to the support inbox by /api/worker/${job}.`,
    });

    return await sendEmail(process.env.SUPPORT_EMAIL, `[Alert] The nightly job ${job} failed`, rendered);
  } catch (e) {
    console.error("Failed to send nightly job alert email:", loggable(e));
    return false;
  }
}

export async function sendSupportTicketResolvedEmail(
  to: string,
  ticketSubject: string,
  replyMessage: string | null | undefined
): Promise<boolean> {
  if (!canSend()) return false;

  const safeSubject = escapeHtml(ticketSubject || "your issue");
  const replyBlock = replyMessage
    ? `<div style="margin-top:12px;padding:10px 12px;border:1px solid rgba(52,211,153,0.3);background:rgba(16,185,129,0.08);border-radius:8px;color:#6ee7b7;font-size:13px;line-height:1.6;">${escapeHtml(replyMessage).replace(/\n/g, "<br/>")}</div>`
    : "";

  try {
    const rendered = renderEmail({
      preview: `Your ticket about "${truncate(ticketSubject || "your issue", 60)}" has been resolved.`,
      theme: "success",
      heading: "Your ticket has been resolved",
      bodyHtml: `
        <p style="margin:0 0 12px 0;">Your ticket about <strong>${safeSubject}</strong> has been resolved.</p>
        ${replyBlock}
      `,
      primaryCtaLabel: "Open Support",
      primaryCtaUrl: appUrl("/support"),
      footerNote: "You are receiving this because your support ticket was resolved.",
    });

    return await sendEmail(to, "Your support ticket has been resolved", rendered);
  } catch (e) {
    console.error("Failed to send support ticket resolved email:", loggable(e));
    return false;
  }
}

/** True when Resend accepted the email. */
export async function sendReconnectEmail(
  to: string,
  platform: string
): Promise<boolean> {
  if (!canSend()) return false;

  const platformName = providerLabel(platform);

  try {
    const rendered = renderEmail({
      preview: `Reconnect ${platformName} to keep scheduled publishing running.`,
      theme: "warning",
      heading: "Reconnect required",
      bodyHtml: `
        <p style="margin:0 0 12px 0;">Your <strong>${escapeHtml(platformName)}</strong> connection needs attention.</p>
        <p style="margin:0;">This usually happens when tokens expire or permissions are revoked. Reconnecting now prevents future posts from failing.</p>
      `,
      primaryCtaLabel: "Reconnect in Settings",
      primaryCtaUrl: appUrl("/settings?tab=connected"),
      secondaryCtaLabel: "View scheduled posts",
      secondaryCtaUrl: appUrl("/scheduled"),
      footerNote: "Pro tip: reconnecting proactively is the easiest way to protect your posting streak.",
    });

    return await sendEmail(to, "Platform reconnection needed", rendered);
  } catch (e) {
    console.error("Failed to send reconnect email:", loggable(e));
    return false;
  }
}

/** "Thu, Dec 10, 3:30 PM UTC"; the recipient's time zone is unknown here. */
function formatUtc(iso: string) {
  const t = Date.parse(iso);
  if (Number.isNaN(t)) return null;
  const when = new Date(t).toLocaleString("en-US", {
    timeZone: "UTC",
    weekday: "short",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
  return `${when} UTC`;
}

/**
 * Posts prepared through the API are waiting for the person who connected the accounts. A plain
 * summary only (platforms, accounts, times, key name): never the caption text or the video.
 * True only when Resend accepted the message; false when email is not configured, Resend refused
 * it, or sending threw.
 */
export async function sendApprovalNeededEmail(
  to: string,
  args: {
    count: number;
    platforms: string[];
    targets: Array<{ platform: string; account: string; scheduledFor: string | null }>;
    approvalUrl: string;
    keyName: string | null;
  }
): Promise<boolean> {
  if (!canSend()) return false;

  const platformText = humanList(args.platforms.map(providerLabel));
  const posts = args.count === 1 ? "1 post" : `${args.count} posts`;
  const prepared = args.keyName
    ? `"${args.keyName}" prepared ${posts} for ${platformText}.`
    : `${posts} ${args.count === 1 ? "was" : "were"} prepared for ${platformText}.`;
  const rows = args.targets
    .map((t) => {
      const when = (t.scheduledFor && formatUtc(t.scheduledFor)) || "as soon as you approve";
      return `<li style="margin:0 0 6px 0;"><strong>${escapeHtml(providerLabel(t.platform))}</strong> · ${escapeHtml(t.account)} · ${escapeHtml(when)}</li>`;
    })
    .join("");

  try {
    const rendered = renderEmail({
      preview: `${posts} for ${platformText} ${args.count === 1 ? "is" : "are"} waiting for your approval.`,
      theme: "warning",
      heading: "Review and approve your post",
      bodyHtml: `
        <p style="margin:0 0 12px 0;">${escapeHtml(prepared)}</p>
        <ul style="margin:0 0 12px 0;padding-left:18px;">${rows}</ul>
        <p style="margin:0;">Nothing is published until you approve it. Posts not approved within 7 days are removed.</p>
      `,
      primaryCtaLabel: "Review and approve",
      primaryCtaUrl: args.approvalUrl,
      footerNote: "You get this email when an API key or AI app prepares posts for accounts you connected. Turn it off in Settings → Notifications.",
    });

    return await sendEmail(to, "A post is waiting for your approval", rendered);
  } catch (e) {
    console.error("Failed to send approval email:", loggable(e));
    return false;
  }
}

/**
 * Sent right after posts were approved in the chat of an AI app, so a person who did not press the
 * button finds out while the posts can still be stopped. Always sent: it is a safety notice. The link
 * only opens a page; nothing changes until a button there is pressed. True only when Resend accepted it.
 */
export async function sendApprovedInChatEmail(
  to: string,
  args: { appName: string; targets: Array<{ platform: string; account: string; goesOutAt: string }>; stopUrl: string }
): Promise<boolean> {
  if (!canSend()) return false;
  const posts = args.targets.length === 1 ? "1 post" : `${args.targets.length} posts`;
  const rows = args.targets
    .map((t) => `<li style="margin:0 0 6px 0;"><strong>${escapeHtml(providerLabel(t.platform))}</strong> · ${escapeHtml(t.account)} · ${escapeHtml(formatUtc(t.goesOutAt) ?? "soon")}</li>`)
    .join("");
  try {
    const rendered = renderEmail({
      preview: `${posts} will go out. You can still stop ${args.targets.length === 1 ? "it" : "them"}.`,
      theme: "warning",
      heading: `Approved from ${args.appName}`,
      bodyHtml: `
        <p style="margin:0 0 12px 0;">${posts} ${args.targets.length === 1 ? "was" : "were"} approved in your ${escapeHtml(args.appName)} chat and will go out at:</p>
        <ul style="margin:0 0 12px 0;padding-left:18px;">${rows}</ul>
        <p style="margin:0;"><strong>Was this not you?</strong> Stop ${args.targets.length === 1 ? "it" : "them"} now, then turn off approving in the chat in Settings, under AI &amp; API.</p>
      `,
      primaryCtaLabel: args.targets.length === 1 ? "See or stop this post" : "See or stop these posts",
      primaryCtaUrl: args.stopUrl,
      footerNote: "We send this every time posts are approved in the chat of an AI app you connected.",
    });
    return await sendEmail(to, `Approved from ${args.appName}: ${posts}`, rendered);
  } catch (e) {
    console.error("Failed to send approved in chat email:", loggable(e));
    return false;
  }
}

const ACCESS_TEXT: Record<string, string> = {
  read: "It can look at these accounts, your uploads and your posts, and can't change anything.",
  prepare: "It can upload videos and prepare posts. Nothing is published until you approve it.",
  auto: "It can upload videos and prepare posts, and where ClipDash allows it posts go out without your approval.",
};

/** Sent after every new connection, and (`changed`) when an app got more access in Settings, so a person who was tricked into one, or whose login was used, finds out. */
export async function sendAppConnectedEmail(
  to: string,
  args: { appName: string; workspace: string; access: string; accounts: string[]; changed?: boolean; chatApproval?: boolean }
): Promise<boolean> {
  if (!canSend()) return false;
  try {
    const rendered = renderEmail({
      preview: args.changed ? `${args.appName} can now do more with your ${BRAND_NAME} account.` : `${args.appName} can now use your ${BRAND_NAME} account.`,
      theme: "neutral",
      heading: args.changed ? `${args.appName} has more access` : `${args.appName} is connected`,
      bodyHtml: `
        <p style="margin:0 0 12px 0;">You ${args.changed ? "gave" : "connected"} <strong>${escapeHtml(args.appName)}</strong> ${args.changed ? "more access" : ""} to your ${BRAND_NAME} account, in the workspace ${escapeHtml(args.workspace)}.</p>
        <p style="margin:0 0 12px 0;">${escapeHtml(ACCESS_TEXT[args.access] ?? ACCESS_TEXT.prepare)}</p>
        ${args.chatApproval ? `<p style="margin:0 0 12px 0;">Approving in the chat is on: the ${BRAND_NAME} box in the chat has an Approve button, and ${escapeHtml(args.appName)} could press it itself.</p>` : ""}
        <p style="margin:0 0 12px 0;">Accounts: ${escapeHtml(humanList(args.accounts))}</p>
        <p style="margin:0;"><strong>Was this not you?</strong> Disconnect it now, then change your password.</p>
      `,
      primaryCtaLabel: "See or disconnect it",
      primaryCtaUrl: appUrl("/settings?tab=api"),
      footerNote: "We send this every time an AI app is connected to your account or gets more access.",
    });
    return await sendEmail(to, args.changed ? `${args.appName} got more access to your ${BRAND_NAME} account` : `${args.appName} was connected to your ${BRAND_NAME} account`, rendered);
  } catch (e) {
    console.error("Failed to send app connected email:", loggable(e));
    return false;
  }
}

/** An old code or token of the app was used again, which can mean that it was stolen. */
export async function sendAppStoppedEmail(to: string, args: { appName: string }): Promise<boolean> {
  if (!canSend()) return false;
  try {
    const rendered = renderEmail({
      preview: `We disconnected ${args.appName} from your account to be safe.`,
      theme: "warning",
      heading: `We disconnected ${args.appName}`,
      bodyHtml: `
        <p style="margin:0 0 12px 0;">An old sign-in of <strong>${escapeHtml(args.appName)}</strong> was used a second time. That can happen by accident, but it can also mean that someone copied it, so we disconnected the app.</p>
        <p style="margin:0 0 12px 0;">Posts you already approved still go out. Posts that would have gone out without your approval now wait for it.</p>
        <p style="margin:0;">To use the app again, connect it once more from the app.</p>
      `,
      primaryCtaLabel: "See what it did",
      primaryCtaUrl: appUrl("/settings?tab=api"),
    });
    return await sendEmail(to, `We disconnected ${args.appName} from your ${BRAND_NAME} account`, rendered);
  } catch (e) {
    console.error("Failed to send app stopped email:", loggable(e));
    return false;
  }
}
