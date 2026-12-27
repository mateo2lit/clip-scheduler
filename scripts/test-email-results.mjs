// Run: node --test scripts/test-email-results.mjs
// Callers are told whether an email was really accepted, and refusals are logged without addresses.
import test from "node:test";
import assert from "node:assert/strict";
import { loadTs } from "./harness.mjs";

function mailer(results, { key = "re_test" } = {}) {
  const sent = [];
  const logs = [];
  const log = (...a) => logs.push(a.join(" "));
  class Resend {
    emails = {
      send: async (mail) => {
        sent.push(mail);
        const next = results.shift() ?? { data: { id: "1" }, error: null };
        if (next instanceof Error) throw next;
        return next;
      },
    };
  }
  const email = loadTs("src/lib/email.ts", {
    mocks: { resend: { Resend } },
    env: { ...(key ? { RESEND_API_KEY: key } : {}), SUPPORT_EMAIL: "help@clipdash.test", SUPPORT_ADMIN_SECRET: "top-secret", NEXT_PUBLIC_APP_URL: "https://clipdash.test" },
    console: { error: log, warn: log, log, info: log },
  });
  return { email, sent, logs };
}
const refused = (name) => ({ data: null, error: { name, message: "Refused for user@example.test" } });

test("true only when the email was accepted", async () => {
  assert.equal(await mailer([]).email.sendReconnectEmail("user@example.test", "youtube"), true);
  assert.equal(await mailer([refused("daily_quota_exceeded")]).email.sendReconnectEmail("user@example.test", "youtube"), false);
  assert.equal(await mailer([new Error("offline")]).email.sendReconnectEmail("user@example.test", "youtube"), false);
  assert.equal(await mailer([refused("validation_error")]).email.sendPostFailedEmail("user@example.test", "T", "x", "e"), false);
  assert.equal(await mailer([refused("validation_error")]).email.sendStuckPostsAlertEmail(1, 20), false);
});

test("without a key nothing is sent, and the logs say so once", async () => {
  const { email, sent, logs } = mailer([], { key: null });
  assert.equal(await email.sendReconnectEmail("user@example.test", "youtube"), false);
  assert.equal(await email.sendPostSuccessEmail("user@example.test", "T", ["x"]), false);
  assert.equal(sent.length, 0);
  assert.equal(logs.length, 1);
});

test("a refusal is logged with its reason and without addresses", async () => {
  const { email, logs } = mailer([refused("daily_quota_exceeded")]);
  await email.sendTeamInviteEmail("user@example.test", "owner@example.test", "Team");
  assert.match(logs.join("\n"), /daily_quota_exceeded/);
  assert.doesNotMatch(logs.join("\n"), /@example\.test/);
});

test("a rate limit is tried once more", async () => {
  const { email, sent } = mailer([refused("rate_limit_exceeded")]);
  assert.equal(await email.sendReconnectEmail("user@example.test", "youtube"), true);
  assert.equal(sent.length, 2);
});

test("emails link to the right Settings tab and to the invites page", async () => {
  const { email, sent } = mailer([]);
  await email.sendReconnectEmail("user@example.test", "youtube");
  assert.match(sent[0].html, /settings\?tab=connected"[^>]*>Reconnect in Settings/);
  assert.match(sent[0].html, /settings\?tab=notifications/);
  await email.sendTeamInviteEmail("user@example.test", "owner", "Team");
  assert.match(sent[1].html, /href="https:\/\/clipdash\.test\/invites"/);
});

test("the support email never carries the admin secret", async () => {
  const { email, sent } = mailer([]);
  await email.sendSupportTicketAdminEmail("Help", "Text", "bug", "user@example.test", "t1");
  assert.doesNotMatch(sent[0].html + sent[0].text, /top-secret/);
  assert.match(sent[0].html, /\/admin\/support"/);
});

test("failure emails give the plain reason, not the platform's raw answer", async () => {
  const { email, sent } = mailer([]);
  const raw = 'TikTok upload init failed: 403 {"error":{"code":"spam_risk_too_many_posts","log_id":"2026"}}';
  await email.sendPostFailedEmail("user@example.test", "T", "tiktok", raw);
  await email.sendGroupSummaryEmail("user@example.test", "T", [{ platform: "tiktok", ok: false, error: raw }, { platform: "x", ok: true }]);
  for (const { html } of sent) {
    assert.match(html, /daily posting limit for this account was reached/);
    assert.doesNotMatch(html, /spam_risk|log_id|403/);
  }
});

test("a failure email keeps ClipDash's own warning whole", async () => {
  const { email, sent } = mailer([]);
  const own = "This post may have been published, but Clip Dash couldn't save that. Check the platform before retrying, or it may post twice.";
  await email.sendPostFailedEmail("user@example.test", "T", "x", own);
  assert.match(sent[0].html, /but ClipDash couldn/);
  assert.match(sent[0].html, /Check the platform before retrying, or it may post twice\./);
});

test("the nightly job alert goes to the support inbox with counts and platform names", async () => {
  const { email, sent } = mailer([]);
  assert.equal(await email.sendNightlyJobAlertEmail({ job: "refresh-tokens", problem: "Most accounts could not be renewed.",
    platforms: [{ provider: "x", tried: 4, failed: 3 }, { provider: "bluesky", tried: 2, failed: 0 }] }), true);
  assert.equal(sent[0].to, "help@clipdash.test");
  assert.match(sent[0].html, /X: 3 of 4 failed/);
  assert.doesNotMatch(sent[0].html, /Bluesky/);
});
