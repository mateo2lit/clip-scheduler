// Run: node --test scripts/test-trial-emails.mjs
// The Stripe webhook emails the team's owner when a trial starts and before it ends: once each, never
// after a cancellation, and never at the cost of the webhook or the plan it saves.
import test from "node:test";
import assert from "node:assert/strict";
import { loadTs, nextServer } from "./harness.mjs";
import { fakeSupabase } from "./fakeSupabase.mjs";

const NOW = Date.parse("2026-12-26T12:00:00Z");
const sec = (ms) => Math.floor(ms / 1000);
const DAY = 24 * 60 * 60 * 1000;
const TRIAL_END = sec(NOW + 7 * DAY);

const sub = (over = {}) => ({
  id: "sub_1", customer: "cus_1", status: "trialing", trial_start: sec(NOW), trial_end: TRIAL_END,
  cancel_at: null, cancel_at_period_end: false, discounts: [],
  items: { data: [{ price: { id: "price_creator", unit_amount: 999, currency: "usd", recurring: { interval: "month", interval_count: 1 } } }] },
  ...over,
});
const started = { type: "checkout.session.completed", created: sec(NOW), data: { object: { metadata: { team_id: "t" }, subscription: "sub_1" } } };
const ending = { type: "customer.subscription.trial_will_end", created: sec(NOW), data: { object: { id: "sub_1" } } };

/** Resend, as documented: an email with a key it saw in the last 24 hours is answered but not sent again. */
function resendService(clock, { fail, hang } = {}) {
  const delivered = [];
  const keys = new Map();
  class Resend {
    emails = {
      send: async (mail, options) => {
        if (hang) return new Promise(() => {});
        if (fail) return fail();
        const key = options?.idempotencyKey;
        if (key && clock.now - (keys.get(key) ?? -Infinity) < DAY) return { data: { id: "again" }, error: null };
        if (key) keys.set(key, clock.now);
        delivered.push(mail);
        return { data: { id: "new" }, error: null };
      },
    };
  }
  return { Resend, delivered, keys };
}

function setup({ live = sub(), service, clock = { now: NOW }, owner = true, stored = null } = {}) {
  service ??= resendService(clock);
  const db = fakeSupabase({
    teams: [{ id: "t", stripe_customer_id: "cus_1", stripe_subscription_id: stored, plan: "none", plan_status: "inactive", trial_ends_at: null, onboarding_completed_at: null }],
    team_members: owner ? [{ team_id: "t", user_id: "u1", role: "owner" }, { team_id: "t", user_id: "u2", role: "member" }] : [],
  });
  const client = { ...db.client, auth: { admin: { getUserById: async (id) => ({ data: { user: { email: `${id}@example.test` } }, error: null }) } } };
  const logs = [];
  let event;
  const stripe = {
    webhooks: { constructEvent: () => event },
    subscriptions: { retrieve: async () => live, list: async () => ({ data: [] }) },
  };
  const deliver = async (e, at = clock.now) => {
    event = e;
    clock.now = at;
    const route = loadTs("src/app/api/stripe/webhook/route.ts", {
      now: at,
      env: { RESEND_API_KEY: "re_test", STRIPE_WEBHOOK_SECRET: "x", STRIPE_CREATOR_PRICE_ID: "price_creator", STRIPE_CREATOR_ANNUAL_PRICE_ID: "price_creator_year", NEXT_PUBLIC_APP_URL: "https://clipdash.test" },
      console: { error: (...a) => logs.push(a.join(" ")), warn() {}, log() {}, info() {} },
      mocks: {
        "next/server": nextServer, "@/lib/supabaseAdmin": { supabaseAdmin: client },
        resend: { Resend: service.Resend },
        stripe: { __esModule: true, default: function Stripe() { return stripe; } },
      },
    });
    const res = await route.POST(new Request("https://clipdash.test/api/stripe/webhook", { method: "POST", body: "{}", headers: { "stripe-signature": "s" } }));
    return res.status;
  };
  return { deliver, service, team: () => db.tables.teams[0], logs };
}

test("a started trial: the owner is told the amount, the date and how to cancel, and the plan is saved", async () => {
  const s = setup();
  assert.equal(await s.deliver(started), 200);
  assert.equal(s.team().plan_status, "trialing");
  assert.equal(s.service.delivered.length, 1);
  const [mail] = s.service.delivered;
  assert.equal(mail.to, "u1@example.test");
  assert.equal(mail.subject, "Your free trial has started");
  assert.match(mail.html, /<div[^>]*>\$9\.99<\/div>\s*<div[^>]*>January 2, 2027 at 12:00.PM UTC<\/div>\s*<div[^>]*>Your plan renews every month/);
  assert.match(mail.text, /First charge\n\$9\.99\nJanuary 2, 2027 at 12:00.PM UTC\nYour plan renews every month/);
  assert.match(mail.html, /trial-card[^>]*>\s*<div[^>]*>ClipDash<\/div>.*\s+<div[^>]*background-color:#60a5fa;background-image:linear-gradient/);
  assert.doesNotMatch(mail.html, /Notification|Manage notification settings/);
  assert.match(mail.html, /font-size:16px;line-height:24px/);
  assert.match(mail.html, /line-height:44px[^>]*>Post your first video/);
  assert.match(mail.html, /text-decoration:underline[^>]*>See or cancel your plan/);
  assert.match(mail.html, /<strong>Creator<\/strong>/);
  assert.match(mail.html, /You haven't been charged/);
  assert.match(mail.html, /until you\u00a0cancel\./);
  assert.match(mail.html, /started a free\u00a0trial\./);
  assert.match(mail.html, /https:\/\/clipdash\.test\/settings\?tab=subscription/);
});

test("the same event again sends nothing more, right away or days later", async () => {
  const s = setup({ stored: "sub_1" });
  for (const event of [started, ending]) {
    s.service.delivered.length = 0;
    s.service.keys.clear();
    assert.equal(await s.deliver(event, NOW), 200);
    assert.equal(await s.deliver(event, NOW + 60_000), 200);
    assert.equal(await s.deliver(event, NOW + 22 * 60 * 60 * 1000), 200);
    assert.equal(await s.deliver(event, NOW + 25 * 60 * 60 * 1000), 200, "after the email service has forgotten the key");
    assert.equal(s.service.delivered.length, 1, event.type);
  }
});

test("the reminder before the end, and another one when the trial was extended", async () => {
  const clock = { now: NOW };
  const service = resendService(clock);
  const s = setup({ service, clock, stored: "sub_1" });
  assert.equal(await s.deliver(ending), 200);
  assert.equal(service.delivered[0].subject, "Your free trial ends on January 2, 2027");
  const mail = service.delivered[0];
  assert.match(mail.html, /<h1[^>]*>Your free trial ends on January 2, 2027<\/h1>/);
  assert.match(mail.text, /\$9\.99\nJanuary 2, 2027 at 12:00.PM UTC\nYour plan renews every month.*\n\nCancel in Settings/);
  assert.equal(mail.html.match(/href=/g).length, 1);
  for (const body of [mail.html, mail.text]) {
    assert.match(body, /See or cancel your plan/);
    assert.match(body, /settings\?tab=subscription/);
    assert.doesNotMatch(body, /Notification|\/uploads|Post a video|tab=notifications/);
  }
  await setup({ service, clock, stored: "sub_1", live: sub({ trial_end: TRIAL_END + 86400 }) }).deliver(ending);
  assert.equal(service.delivered.length, 2);
});

test("yearly plans, discounts and an unknown price are described as they are", async () => {
  const yearly = { items: { data: [{ price: { id: "price_creator_year", unit_amount: 9800, currency: "usd", recurring: { interval: "year", interval_count: 1 } } }] } };
  const text = async (over) => { const s = setup({ live: sub(over) }); await s.deliver(started); return s.service.delivered[0].text; };
  assert.match(await text(yearly), /\$98\nJanuary 2, 2027 at 12:00.PM UTC\nYour plan renews every year/);
  assert.match(await text({ discounts: ["di_1"] }), /\$9\.99 \(less your discount\)\nJanuary 2/);
  assert.match(await text({ items: { data: [] } }), /Your plan's price\nJanuary 2/);
  const quarter = { price: { ...yearly.items.data[0].price, currency: "eur", recurring: { interval: "month", interval_count: 3 } } };
  assert.match(await text({ items: { data: [quarter] } }), /€98\n.*UTC\nYour plan renews every 3 months/);
});

test("nobody is emailed about a charge that won't come", async () => {
  const cases = {
    "cancelled, runs to the end": { cancel_at_period_end: true },
    "cancelled for the day the trial ends": { cancel_at: TRIAL_END },
    "already ended": { status: "canceled" },
    "already paying": { status: "active" },
    "no trial": { status: "active", trial_start: null, trial_end: null },
  };
  for (const [name, over] of Object.entries(cases)) {
    for (const event of [started, ending]) {
      const s = setup({ live: sub(over), stored: "sub_1" });
      assert.equal(await s.deliver(event), 200, name);
      assert.equal(s.service.delivered.length, 0, `${name}: ${event.type}`);
    }
  }
  const other = setup({ stored: "sub_newer" });
  await other.deliver(ending);
  assert.equal(other.service.delivered.length, 0, "another subscription than the team's");
});

test("a failing email never fails the webhook or keeps the plan from being saved", async () => {
  const problems = {
    refused: { fail: () => ({ data: null, error: { name: "validation_error", message: "Refused for u1@example.test" } }) },
    offline: { fail: () => { throw new Error("offline"); } },
  };
  for (const [name, how] of Object.entries(problems)) {
    const s = setup({ service: resendService({ now: NOW }, how) });
    assert.equal(await s.deliver(started), 200, name);
    assert.equal(s.team().plan_status, "trialing", name);
    assert.ok(s.team().onboarding_completed_at, name);
    assert.equal(s.logs.length, 1, name);
    assert.doesNotMatch(s.logs.join(), /@example/);
  }
  const noOwner = setup({ owner: false });
  assert.equal(await noOwner.deliver(started), 200);
  assert.equal(noOwner.service.delivered.length, 0);
});

test("an email service that never answers is given up on", { timeout: 20_000 }, async () => {
  const s = setup({ service: resendService({ now: NOW }, { hang: true }) });
  assert.equal(await s.deliver(started), 200);
  assert.equal(s.team().plan_status, "trialing");
  assert.match(s.logs.join(), /took too long/);
});

test("what Stripe sends is escaped in the email", async () => {
  const { exports: email, sent } = (() => {
    const sent = [];
    class Resend { emails = { send: async (m) => { sent.push(m); return { data: {}, error: null }; } }; }
    return { exports: loadTs("src/lib/email.ts", { mocks: { resend: { Resend } }, env: { RESEND_API_KEY: "k" } }), sent };
  })();
  const details = { planName: "<b>x</b>", amount: "<i>1</i>", every: "<u>month</u>", chargeDate: "<s>today</s>", chargeTime: "<em>noon</em>", hasDiscount: false, idempotencyKey: "k" };
  await email.sendTrialStartedEmail("a@example.test", details);
  await email.sendTrialEndingEmail("a@example.test", details);
  for (const { html } of sent) assert.doesNotMatch(html, /<b>x|<i>1|<u>month|<s>today|<em>noon/);
});
