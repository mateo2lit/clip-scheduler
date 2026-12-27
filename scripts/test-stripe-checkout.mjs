// Run: node --test scripts/test-stripe-checkout.mjs
// Checkout sells one subscription per team: a team that already has a live one (active, trialing or
// past due) goes to the billing portal. Stripe is asked, because our own row can be behind.
import test from "node:test";
import assert from "node:assert/strict";
import { eqArg, fakeDb, loadTs, nextServer, teamAuthAs } from "./harness.mjs";

const ENV = {
  NEXT_PUBLIC_SITE_URL: "https://clipdash.test",
  STRIPE_CREATOR_PRICE_ID: "price_creator",
  STRIPE_TEAM_PRICE_ID: "price_team",
  NEXT_PUBLIC_STRIPE_TEAM_ANNUAL_PRICE_ID: "price_team_year",
};
const missing = () => Object.assign(new Error("No such object"), { code: "resource_missing" });
const sub = (id, status, over = {}) => ({
  id, status, customer: "cus_1", trial_end: null, cancel_at: null, cancel_at_period_end: false,
  items: { data: [{ current_period_end: 1_800_000_000, price: { id: "price_team", unit_amount: 1999, recurring: { interval: "month" } } }] },
  ...over,
});

async function checkout({ team = {}, listed = [], stored = {}, open = [], role = "owner", priceId = "price_creator", saveError = null, customer = { id: "cus_1" }, stuck = {}, returnTo, billingPeriod } = {}) {
  const calls = { sessions: [], portals: [], customers: [], expired: [] };
  const db = fakeDb({
    teams: (q) => q.payload
      ? { data: null, error: saveError }
      : { data: { stripe_customer_id: null, plan_status: "inactive", stripe_subscription_id: null, ...team }, error: null },
    team_members: () => ({ data: { user_id: "u" }, error: null }),
  });
  const stripe = {
    subscriptions: {
      list: async () => { if (listed instanceof Error) throw listed; return { data: listed }; },
      retrieve: async (id) => { if (!stored[id]) throw missing(); return stored[id]; },
    },
    customers: { retrieve: async () => { if (customer instanceof Error) throw customer; return customer; }, create: async (params, options) => { calls.customers.push({ params, options }); return { id: "cus_new" }; } },
    checkout: { sessions: {
      create: async (p) => { calls.sessions.push(p); return { url: "https://checkout.test/s" }; },
      list: async () => ({ data: open }),
      expire: async (id) => { if (stuck[id]) throw new Error("not open"); calls.expired.push(id); },
      retrieve: async (id) => ({ id, status: stuck[id] }),
    } },
    billingPortal: { sessions: { create: async (p) => { calls.portals.push(p); return { url: "https://portal.test/p" }; } } },
  };
  function Stripe() { return stripe; }
  const { POST } = loadTs("src/app/api/stripe/checkout/route.ts", {
    env: ENV,
    mocks: {
      "next/server": nextServer,
      "@/lib/supabaseAdmin": { supabaseAdmin: db },
      "@/lib/teamAuth": teamAuthAs({ userId: "u", teamId: "team_1", role }),
      stripe: { __esModule: true, default: Stripe },
    },
  });
  const res = await POST(new Request("https://clipdash.test/api/stripe/checkout", { method: "POST", body: JSON.stringify({ priceId, returnTo, billingPeriod }) }));
  return { status: res.status, body: await res.json(), calls, db };
}
const plain = (v) => JSON.parse(JSON.stringify(v));

test("cancel returns to the chosen setup period or Settings, never a supplied address", async () => {
  const settings = "/settings?tab=subscription&checkout=canceled";
  for (const [returnTo, billingPeriod, path] of [
    [undefined, undefined, settings],
    ["settings", "annual", settings],
    ["https://other.test", "annual", settings],
    ["//other.test", "monthly", settings],
    ["onboarding", "annual", "/onboarding?step=plan&period=annual"],
    ["onboarding", "monthly", "/onboarding?step=plan&period=monthly"],
    ["onboarding", "annual&redirect=//other.test", "/onboarding?step=plan&period=monthly"],
  ]) {
    const { calls } = await checkout({ returnTo, billingPeriod });
    assert.equal(calls.sessions[0].cancel_url, ENV.NEXT_PUBLIC_SITE_URL + path);
    assert.equal(calls.sessions[0].success_url, ENV.NEXT_PUBLIC_SITE_URL + "/welcome");
  }
});

test("a first purchase: new customer, 7-day trial, checkout page", async () => {
  const { status, body, calls } = await checkout();
  assert.equal(status, 200);
  assert.equal(body.url, "https://checkout.test/s");
  assert.equal(calls.sessions[0].customer, "cus_new");
  assert.deepEqual(plain(calls.sessions[0].subscription_data), { trial_period_days: 7 });
  assert.ok(calls.customers[0].options.idempotencyKey);
});

for (const status of ["active", "trialing", "past_due"]) {
  test(`a team with a subscription that is ${status} goes to the portal, even if our own row is behind`, async () => {
    const { body, calls, db } = await checkout({ team: { stripe_customer_id: "cus_1" }, listed: [sub("sub_old", "canceled"), sub("sub_1", status)] });
    assert.equal(body.url, "https://portal.test/p");
    assert.equal(calls.sessions.length, 0);
    assert.equal(calls.portals[0].customer, "cus_1");
    const update = db.queries.find((q) => q.table === "teams" && q.payload?.stripe_subscription_id);
    assert.equal(update.payload.plan, "team");
    assert.equal(update.payload.plan_status, status);
    assert.equal(eqArg(update, "id"), "team_1");
  });
}

test("a live stored subscription that the customer's list does not show also goes to the portal", async () => {
  const { body, calls } = await checkout({
    team: { stripe_customer_id: "cus_1", stripe_subscription_id: "sub_9" },
    stored: { sub_9: sub("sub_9", "active", { customer: "cus_9" }) },
  });
  assert.equal(body.url, "https://portal.test/p");
  assert.equal(calls.portals[0].customer, "cus_9");
});

test("an ended or unknown stored subscription does not block buying again, without a second trial", async () => {
  for (const stored of [{ sub_9: sub("sub_9", "canceled") }, {}]) {
    const { body, calls } = await checkout({ team: { stripe_customer_id: "cus_1", stripe_subscription_id: "sub_9", plan_status: "active" }, stored });
    assert.equal(body.url, "https://checkout.test/s");
    assert.deepEqual(plain(calls.sessions[0].subscription_data), {});
  }
});

test("a customer id Stripe no longer knows is replaced", async () => {
  const { body, calls } = await checkout({ team: { stripe_customer_id: "cus_gone" }, customer: missing(), listed: missing() });
  assert.equal(body.url, "https://checkout.test/s");
  assert.equal(calls.sessions[0].customer, "cus_new");
});

test("a deleted customer gets a new one, without a second trial", async () => {
  const { body, calls } = await checkout({ team: { stripe_customer_id: "cus_1" }, customer: { id: "cus_1", deleted: true }, listed: [sub("sub_1", "canceled")] });
  assert.equal(body.url, "https://checkout.test/s");
  assert.equal(calls.sessions[0].customer, "cus_new");
  assert.deepEqual(plain(calls.sessions[0].subscription_data), {});
});

test("an older checkout that cannot be closed stops the new one, unless it has expired by itself", async () => {
  for (const status of ["open", "complete"]) {
    const { status: code, body, calls } = await checkout({ team: { stripe_customer_id: "cus_1" }, open: [{ id: "cs_1" }], stuck: { cs_1: status } });
    assert.equal(code, 409);
    assert.match(body.error, /try again/);
    assert.equal(calls.sessions.length, 0);
  }
  assert.equal((await checkout({ team: { stripe_customer_id: "cus_1" }, open: [{ id: "cs_1" }], stuck: { cs_1: "expired" } })).status, 200);
});

test("when Stripe cannot say what the team has, nothing is sold", async () => {
  const { status, calls } = await checkout({ team: { stripe_customer_id: "cus_1" }, listed: new Error("timeout") });
  assert.equal(status, 500);
  assert.equal(calls.sessions.length, 0);
});

test("checkouts left open in other tabs are closed", async () => {
  const { calls } = await checkout({ team: { stripe_customer_id: "cus_1" }, open: [{ id: "cs_1" }, { id: "cs_2" }] });
  assert.deepEqual(calls.expired, ["cs_1", "cs_2"]);
});

test("a new customer that could not be saved stops the checkout", async () => {
  const { status, calls } = await checkout({ saveError: { message: "down" } });
  assert.equal(status, 500);
  assert.equal(calls.sessions.length, 0);
});

test("only our own prices are sold; the ids the pricing buttons use are accepted", async () => {
  assert.equal((await checkout({ priceId: "price_other" })).status, 400);
  assert.equal((await checkout({ priceId: "price_team_year" })).status, 200);
});

test("only the owner can check out", async () => {
  assert.equal((await checkout({ role: "admin" })).status, 403);
});
