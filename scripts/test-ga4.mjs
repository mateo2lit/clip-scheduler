// Run: node --test scripts/test-ga4.mjs
// GA4 key events. `purchase` is sent server-side from the Stripe webhook (Measurement Protocol),
// so the rules that matter are: it never breaks billing (the webhook still answers 200 when GA
// fails), it's skipped without GA4_API_SECRET, and the checkout route only stores a well-formed
// GA client id. Routes are loaded with mocked imports; any unmocked import fails the test.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import * as ga4 from "../src/lib/ga4Server.ts";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function loadModule(relative, mocks, env = {}) {
  const compiled = ts.transpileModule(fs.readFileSync(path.join(root, relative), "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 }, fileName: relative,
  }).outputText;
  const exports = {};
  const context = vm.createContext({
    exports, Request, Response, Promise, Date, JSON, String, Object, Math,
    process: { env },
    console: { error() {}, warn() {}, log() {}, info() {} },
    require(specifier) {
      if (Object.hasOwn(mocks, specifier)) return mocks[specifier];
      throw new Error(`Unmocked import blocked: ${specifier}`);
    },
    fetch() { throw new Error("Unmocked network call blocked"); },
  });
  new vm.Script(compiled, { filename: relative }).runInContext(context, { timeout: 3000 });
  return exports;
}

// Objects built inside the vm have that realm's prototypes; compare plain copies.
const plain = (v) => JSON.parse(JSON.stringify(v));

const nextServer = { NextResponse: { json: (body, init) => Response.json(body, init) } };

/** Swaps global fetch and GA env vars for one test; returns the recorded fetch calls. */
function withNetwork(t, { secret, measurementId, fetchImpl }) {
  const saved = {
    fetch: globalThis.fetch,
    secret: process.env.GA4_API_SECRET,
    id: process.env.NEXT_PUBLIC_GA_MEASUREMENT_ID,
  };
  const calls = [];
  globalThis.fetch = async (url, init) => {
    calls.push({ url: String(url), init });
    return fetchImpl ? fetchImpl(url, init) : new Response(null, { status: 204 });
  };
  if (secret === undefined) delete process.env.GA4_API_SECRET; else process.env.GA4_API_SECRET = secret;
  if (measurementId === undefined) delete process.env.NEXT_PUBLIC_GA_MEASUREMENT_ID;
  else process.env.NEXT_PUBLIC_GA_MEASUREMENT_ID = measurementId;
  t.after(() => {
    globalThis.fetch = saved.fetch;
    if (saved.secret === undefined) delete process.env.GA4_API_SECRET; else process.env.GA4_API_SECRET = saved.secret;
    if (saved.id === undefined) delete process.env.NEXT_PUBLIC_GA_MEASUREMENT_ID;
    else process.env.NEXT_PUBLIC_GA_MEASUREMENT_ID = saved.id;
  });
  return calls;
}

const invoice = (over = {}) => ({
  id: "in_123",
  amount_paid: 999,
  currency: "usd",
  customer: "cus_abc",
  billing_reason: "subscription_cycle",
  parent: {
    type: "subscription_details",
    quote_details: null,
    subscription_details: { subscription: "sub_1", metadata: { team_id: "t1", ga_client_id: "123456789.1700000000" } },
  },
  lines: { data: [{ pricing: { type: "price_details", price_details: { price: "price_creator", product: "prod_1" } } }] },
  ...over,
});

// ---- ga4Server ----

test("sendGa4Event skips without GA4_API_SECRET and makes no request", async (t) => {
  const calls = withNetwork(t, { secret: undefined });
  await ga4.sendGa4Event({ clientId: "1.2", events: [{ name: "purchase" }] });
  assert.equal(calls.length, 0);
});

test("sendGa4Event posts the Measurement Protocol body to the right URL", async (t) => {
  const calls = withNetwork(t, { secret: "s3cret" });
  await ga4.sendGa4Event({ clientId: "123.456", events: [{ name: "purchase", params: { value: 9.99 } }] });
  assert.equal(calls.length, 1);
  const url = new URL(calls[0].url);
  assert.equal(url.origin + url.pathname, "https://www.google-analytics.com/mp/collect");
  assert.equal(url.searchParams.get("measurement_id"), "G-JMCPTQSXGB");
  assert.equal(url.searchParams.get("api_secret"), "s3cret");
  assert.equal(calls[0].init.method, "POST");
  assert.ok(calls[0].init.signal, "has a timeout signal");
  assert.deepEqual(JSON.parse(calls[0].init.body), {
    client_id: "123.456",
    events: [{ name: "purchase", params: { value: 9.99 } }],
  });
});

test("sendGa4Event uses NEXT_PUBLIC_GA_MEASUREMENT_ID when set", async (t) => {
  const calls = withNetwork(t, { secret: "s", measurementId: "G-OTHER" });
  await ga4.sendGa4Event({ clientId: "1.2", events: [{ name: "x" }] });
  assert.equal(new URL(calls[0].url).searchParams.get("measurement_id"), "G-OTHER");
});

test("sendGa4Event never throws, even when fetch rejects", async (t) => {
  withNetwork(t, { secret: "s", fetchImpl: () => Promise.reject(new Error("network down")) });
  await assert.doesNotReject(ga4.sendGa4Event({ clientId: "1.2", events: [{ name: "purchase" }] }));
});

test("buildPurchaseEvent: transaction id, value in dollars, upper-case currency, plan item", () => {
  assert.deepEqual(ga4.buildPurchaseEvent(invoice(), "creator"), {
    name: "purchase",
    params: {
      transaction_id: "in_123",
      value: 9.99,
      currency: "USD",
      items: [{ item_id: "price_creator", item_name: "creator" }],
    },
  });
});

test("price id comes from the line's pricing.price_details (string or expanded Price)", () => {
  assert.equal(ga4.getInvoicePriceId(invoice()), "price_creator");
  const expanded = invoice({ lines: { data: [{ pricing: { type: "price_details", price_details: { price: { id: "price_team" } } } }] } });
  assert.equal(ga4.getInvoicePriceId(expanded), "price_team");
  assert.equal(ga4.getInvoicePriceId(invoice({ lines: { data: [] } })), null);
});

test("client id: stored ga_client_id, else stripe.<customer> for older subscriptions", () => {
  assert.equal(ga4.getInvoiceGaClientId(invoice()), "123456789.1700000000");
  const old = invoice({ parent: { type: "subscription_details", subscription_details: { subscription: "sub_1", metadata: { team_id: "t1" } } } });
  assert.equal(ga4.getInvoiceGaClientId(old), "stripe.cus_abc");
  assert.equal(ga4.getInvoiceGaClientId(invoice({ parent: null, customer: { id: "cus_obj" } })), "stripe.cus_obj");
});

// ---- Stripe webhook ----

function loadWebhook({ event, ga4Module, db }) {
  return loadModule("src/app/api/stripe/webhook/route.ts", {
    "next/server": nextServer,
    stripe: {},
    "@/lib/supabaseAdmin": { supabaseAdmin: db },
    "@/lib/stripe": {
      getStripe: () => ({ webhooks: { constructEvent: () => event } }),
      getPlanFromPriceId: (id) => (id === "price_creator" ? "creator" : "none"),
    },
    "@/lib/ga4Server": ga4Module,
  }, { STRIPE_WEBHOOK_SECRET: "whsec_test" });
}

const noDb = {
  calls: 0,
  from() { this.calls++; throw new Error("invoice.paid must not touch the database"); },
};

const webhookRequest = () =>
  new Request("https://clipdash.test/api/stripe/webhook", {
    method: "POST", body: "{}", headers: { "stripe-signature": "t=1,v1=x" },
  });

test("webhook invoice.paid answers 200 when the GA request rejects", async (t) => {
  const calls = withNetwork(t, { secret: "s", fetchImpl: () => Promise.reject(new Error("GA down")) });
  const route = loadWebhook({
    event: { type: "invoice.paid", data: { object: invoice() } },
    ga4Module: { ...ga4, shouldReportPurchase: () => true },
    db: noDb,
  });
  const res = await route.POST(webhookRequest());
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { received: true });
  assert.equal(calls.length, 1, "the purchase was attempted");
  const body = JSON.parse(calls[0].init.body);
  assert.equal(body.client_id, "123456789.1700000000");
  assert.equal(body.events[0].name, "purchase");
  assert.equal(body.events[0].params.items[0].item_name, "creator");
  assert.equal(noDb.calls, 0);
});

test("webhook invoice.paid answers 200 even if the GA helper itself throws", async () => {
  const route = loadWebhook({
    event: { type: "invoice.paid", data: { object: invoice() } },
    ga4Module: {
      ...ga4,
      shouldReportPurchase: () => true,
      sendGa4Event: () => { throw new Error("boom"); },
    },
    db: noDb,
  });
  const res = await route.POST(webhookRequest());
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { received: true });
});

test("webhook invoice.paid skips zero-amount invoices (trial start)", async (t) => {
  const calls = withNetwork(t, { secret: "s" });
  const route = loadWebhook({
    event: { type: "invoice.paid", data: { object: invoice({ amount_paid: 0, billing_reason: "subscription_create" }) } },
    ga4Module: { ...ga4, shouldReportPurchase: () => true },
    db: noDb,
  });
  const res = await route.POST(webhookRequest());
  assert.equal(res.status, 200);
  assert.equal(calls.length, 0);
});

// ---- Checkout route ----

function loadCheckout({ team, created }) {
  const db = {
    from() {
      const chain = new Proxy({}, {
        get(_, prop) {
          if (prop === "then") return (resolve, reject) => Promise.resolve({ data: team, error: null }).then(resolve, reject);
          return () => chain;
        },
      });
      return chain;
    },
  };
  return loadModule("src/app/api/stripe/checkout/route.ts", {
    "next/server": nextServer,
    "@/lib/supabaseAdmin": { supabaseAdmin: db },
    "@/lib/teamAuth": {
      getTeamContext: async () => ({ ok: true, ctx: { teamId: "team-1", userId: "u1", role: "owner" } }),
      requireOwner: () => null,
    },
    "@/lib/stripe": {
      getStripe: () => ({
        checkout: { sessions: { create: async (args) => { created.push(args); return { url: "https://checkout.stripe.test/s" }; } } },
      }),
    },
  }, { NEXT_PUBLIC_SITE_URL: "https://clipdash.test" });
}

const checkoutRequest = (body) =>
  new Request("https://clipdash.test/api/stripe/checkout", {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
  });

test("checkout keeps a well-formed gaClientId and the 7-day trial for first-time subscribers", async () => {
  const created = [];
  const route = loadCheckout({ team: { stripe_customer_id: "cus_1", stripe_subscription_id: null }, created });
  const res = await route.POST(checkoutRequest({ priceId: "price_creator", gaClientId: "123456789.1700000000" }));
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { url: "https://checkout.stripe.test/s" });
  assert.deepEqual(plain(created[0].subscription_data), {
    trial_period_days: 7,
    metadata: { team_id: "team-1", ga_client_id: "123456789.1700000000" },
  });
  assert.equal(created[0].success_url, "https://clipdash.test/welcome");
});

test("checkout drops a malformed gaClientId", async () => {
  for (const bad of ["GA1.1.123.456", "123", "abc.def", "1.2<script>", 42, null]) {
    const created = [];
    const route = loadCheckout({ team: { stripe_customer_id: "cus_1", stripe_subscription_id: null }, created });
    await route.POST(checkoutRequest({ priceId: "price_creator", gaClientId: bad }));
    assert.deepEqual(plain(created[0].subscription_data.metadata), { team_id: "team-1" }, `dropped ${JSON.stringify(bad)}`);
  }
});

test("checkout gives no trial to a team that had a subscription, but still adds metadata", async () => {
  const created = [];
  const route = loadCheckout({ team: { stripe_customer_id: "cus_1", stripe_subscription_id: "sub_old" }, created });
  await route.POST(checkoutRequest({ priceId: "price_team", gaClientId: "1.2" }));
  assert.deepEqual(plain(created[0].subscription_data), { metadata: { team_id: "team-1", ga_client_id: "1.2" } });
});

// ---- first_post flag on /api/scheduled-posts/create ----

function loadCreate(existingCount) {
  const db = {
    from(table) {
      const q = { insert: null, head: false };
      const answer = () => {
        if (table === "teams") return { data: { plan_status: "active" }, error: null };
        if (q.insert) return { data: { id: "new-row", ...q.insert[0] }, error: null };
        if (q.head) return { data: null, count: existingCount, error: null };
        return { data: [], error: null };
      };
      const chain = new Proxy({}, {
        get(_, prop) {
          if (prop === "then") return (resolve, reject) => Promise.resolve(answer()).then(resolve, reject);
          return (...args) => {
            if (prop === "insert") q.insert = args[0];
            if (prop === "select" && args[1]?.head) q.head = true;
            return chain;
          };
        },
      });
      return chain;
    },
  };
  return loadModule("src/app/api/scheduled-posts/create/route.ts", {
    "next/server": nextServer,
    "@/lib/supabaseAdmin": { supabaseAdmin: db },
    "@/lib/teamAuth": { getTeamContext: async () => ({ ok: true, ctx: { teamId: "t", userId: "u", role: "owner" } }) },
    "@/lib/scheduledPostSettings": loadModule("src/lib/scheduledPostSettings.ts", {}),
    "@/lib/accountLimits": loadModule("src/lib/accountLimits.ts", {}),
  });
}

const createRequest = (over = {}) =>
  new Request("https://clipdash.test/api/scheduled-posts/create", {
    method: "POST",
    body: JSON.stringify({
      group_id: "g1", provider: "youtube", upload_id: "up1",
      scheduled_for: "2026-12-05T15:00:00.000Z", status: "scheduled", ...over,
    }),
  });

test("create flags first_post only for the team's first non-draft post", async () => {
  let json = await (await loadCreate(0).POST(createRequest())).json();
  assert.equal(json.first_post, true);
  assert.equal(json.scheduledPost.id, "new-row");

  json = await (await loadCreate(3).POST(createRequest())).json();
  assert.equal(json.first_post, undefined);

  json = await (await loadCreate(0).POST(createRequest({ status: "draft" }))).json();
  assert.equal(json.first_post, undefined, "saving a draft is not a scheduled post");
});

// shouldReportPurchase: only a subscription's FIRST real payment counts.
const inv = (billing_reason, amount_paid = 999) => ({
  id: "in_1", amount_paid, billing_reason,
  parent: { subscription_details: { subscription: "sub_1", metadata: {} } },
});
const never = async () => { throw new Error("should not look up"); };

test("purchase rule: paid subscription_create counts without a lookup", async () => {
  assert.equal(await ga4.shouldReportPurchase(inv("subscription_create"), never), true);
});

test("purchase rule: $0 trial-start invoice never counts", async () => {
  assert.equal(await ga4.shouldReportPurchase(inv("subscription_create", 0), never), false);
});

test("purchase rule: first paid cycle after a trial counts, renewals do not", async () => {
  assert.equal(await ga4.shouldReportPurchase(inv("subscription_cycle"), async () => false), true);
  assert.equal(await ga4.shouldReportPurchase(inv("subscription_cycle"), async () => true), false);
});

test("purchase rule: upgrades and manual invoices never count", async () => {
  assert.equal(await ga4.shouldReportPurchase(inv("subscription_update"), never), false);
  assert.equal(await ga4.shouldReportPurchase(inv("manual"), never), false);
});
