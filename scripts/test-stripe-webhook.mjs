// Run: node --test scripts/test-stripe-webhook.mjs
// The Stripe webhook writes the team's plan. Supabase reports a failed write in `error`
// instead of throwing, and the route never looked, so a failed write still answered 200 and
// Stripe never retried (a paying customer could stay locked out). A failed write must answer
// 500 so Stripe sends the event again. Handlers are plain updates, so a retry is harmless.
// Subscription updates are applied from the subscription as Stripe has it now, so an older
// event that arrives late cannot overwrite a newer state.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";
import ts from "typescript";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const ENV = { STRIPE_WEBHOOK_SECRET: "whsec_test", STRIPE_CREATOR_PRICE_ID: "price_creator", STRIPE_TEAM_PRICE_ID: "price_team" };

/** Chainable stand-in for supabaseAdmin. `results` maps "table:op" to what the query returns. */
function fakeDb(results = {}) {
  const calls = [];
  return {
    calls,
    from(table) {
      const call = { table, ops: [] };
      calls.push(call);
      const answer = () => {
        const op = call.ops.find(([name]) => ["update", "select", "insert", "delete"].includes(name))?.[0];
        return results[`${table}:${op}`] ?? { data: null, error: null };
      };
      const builder = new Proxy({}, {
        get(_, prop) {
          if (prop === "then") return (resolve, reject) => Promise.resolve(answer()).then(resolve, reject);
          return (...args) => { call.ops.push([prop, ...args]); return builder; };
        },
      });
      return builder;
    },
  };
}

function sub(overrides = {}) {
  return {
    id: "sub_1", customer: "cus_1", status: "active", trial_end: null,
    items: { data: [{ price: { id: "price_creator" } }] },
    ...overrides,
  };
}

function load({ db, event, liveSubscription = sub() }) {
  const relative = "src/app/api/stripe/webhook/route.ts";
  const compiled = ts.transpileModule(fs.readFileSync(path.join(root, relative), "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 }, fileName: relative,
  }).outputText;
  const retrieved = [];
  const stripe = {
    webhooks: { constructEvent: (body, sig, secret) => { if (sig !== "good" || secret !== ENV.STRIPE_WEBHOOK_SECRET) throw new Error("bad sig"); return event; } },
    subscriptions: { retrieve: async (id) => { retrieved.push(id); return liveSubscription; } },
  };
  const mocks = {
    "next/server": { NextResponse: { json: (body, init) => Response.json(body, init) } },
    "@/lib/supabaseAdmin": { supabaseAdmin: db },
    "@/lib/stripe": {
      getStripe: () => stripe,
      getPlanFromPriceId: (id) => (id === ENV.STRIPE_CREATOR_PRICE_ID ? "creator" : id === ENV.STRIPE_TEAM_PRICE_ID ? "team" : "none"),
    },
    stripe: function Stripe() {},
  };
  const exports = {};
  const context = vm.createContext({
    exports, Response, Promise, Date, JSON, Error,
    process: { env: ENV },
    console: { error() {}, warn() {}, log() {} },
    require(specifier) {
      if (Object.hasOwn(mocks, specifier)) return mocks[specifier];
      throw new Error(`Unmocked import blocked: ${specifier}`);
    },
    fetch() { throw new Error("Unmocked network call blocked"); },
  });
  new vm.Script(compiled, { filename: relative }).runInContext(context, { timeout: 3000 });
  return { route: exports, retrieved };
}

const post = (route, sig = "good") =>
  route.POST(new Request("https://clipdash.test/api/stripe/webhook", { method: "POST", body: "{}", headers: sig ? { "stripe-signature": sig } : {} }));

const teamUpdate = (db) => db.calls.find((c) => c.table === "teams" && c.ops.some(([op]) => op === "update"));
// Objects built inside the vm have that realm's prototypes; copy them out to compare.
const updateValues = (call) => JSON.parse(JSON.stringify(call.ops.find(([op]) => op === "update")[1]));

const checkoutEvent = { type: "checkout.session.completed", data: { object: { metadata: { team_id: "team_1" }, subscription: "sub_1" } } };
const updatedEvent = (s) => ({ type: "customer.subscription.updated", data: { object: s } });

test("signature checks are unchanged: missing and bad signatures answer 400", async () => {
  const db = fakeDb();
  const { route } = load({ db, event: checkoutEvent });
  assert.equal((await post(route, null)).status, 400);
  assert.equal((await post(route, "bad")).status, 400);
  assert.equal(db.calls.length, 0);
});

test("checkout completed: writes the plan and answers 200", async () => {
  const db = fakeDb();
  const { route } = load({ db, event: checkoutEvent, liveSubscription: sub({ status: "trialing", trial_end: 1_800_000_000 }) });
  const res = await post(route);
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { received: true });
  assert.deepEqual(updateValues(teamUpdate(db)), {
    stripe_subscription_id: "sub_1", plan: "creator", plan_status: "trialing", trial_ends_at: new Date(1_800_000_000 * 1000).toISOString(),
  });
});

test("checkout completed: a failed write answers 500 so Stripe retries", async () => {
  const db = fakeDb({ "teams:update": { data: null, error: { message: "connection reset" } } });
  const { route } = load({ db, event: checkoutEvent });
  const res = await post(route);
  assert.equal(res.status, 500);
  assert.equal((await res.json()).ok, false);
});

test("subscription updated: writes the subscription's current state from Stripe, not the event's snapshot", async () => {
  const db = fakeDb({ "teams:select": { data: { id: "team_1" }, error: null } });
  // The event is an older snapshot (still trialing on the creator price); Stripe now says active on team.
  const stale = sub({ status: "trialing", trial_end: 1_700_000_000 });
  const { route, retrieved } = load({ db, event: updatedEvent(stale), liveSubscription: sub({ items: { data: [{ price: { id: "price_team" } }] } }) });
  const res = await post(route);
  assert.equal(res.status, 200);
  assert.deepEqual(retrieved, ["sub_1"]);
  assert.deepEqual(updateValues(teamUpdate(db)), { stripe_subscription_id: "sub_1", plan: "team", plan_status: "active", trial_ends_at: null });
});

test("subscription updated, in order: the same values as before are written", async () => {
  for (const [status, expected] of [["trialing", "trialing"], ["active", "active"], ["past_due", "past_due"], ["canceled", "canceled"], ["unpaid", "canceled"], ["incomplete", "inactive"]]) {
    const db = fakeDb({ "teams:select": { data: { id: "team_1" }, error: null } });
    const s = sub({ status });
    const { route } = load({ db, event: updatedEvent(s), liveSubscription: s });
    assert.equal((await post(route)).status, 200);
    assert.equal(updateValues(teamUpdate(db)).plan_status, expected, status);
    assert.equal(updateValues(teamUpdate(db)).plan, "creator");
  }
});

test("subscription updated for an unknown customer: nothing to do, 200", async () => {
  const db = fakeDb({ "teams:select": { data: null, error: { code: "PGRST116", message: "0 rows" } } });
  const { route } = load({ db, event: updatedEvent(sub()) });
  assert.equal((await post(route)).status, 200);
  assert.equal(teamUpdate(db), undefined);
});

test("subscription updated: a failed team lookup or write answers 500", async () => {
  {
    const db = fakeDb({ "teams:select": { data: null, error: { code: "08006", message: "connection failure" } } });
    const { route } = load({ db, event: updatedEvent(sub()) });
    assert.equal((await post(route)).status, 500);
  }
  {
    const db = fakeDb({ "teams:select": { data: { id: "team_1" }, error: null }, "teams:update": { data: null, error: { message: "timeout" } } });
    const { route } = load({ db, event: updatedEvent(sub()) });
    assert.equal((await post(route)).status, 500);
  }
});

test("subscription deleted and payment failed: same writes as before; a failed write answers 500", async () => {
  {
    const db = fakeDb();
    const { route } = load({ db, event: { type: "customer.subscription.deleted", data: { object: sub({ status: "canceled" }) } } });
    assert.equal((await post(route)).status, 200);
    const call = teamUpdate(db);
    assert.deepEqual(updateValues(call), { plan: "none", plan_status: "canceled" });
    assert.ok(call.ops.some(([op, col, val]) => op === "eq" && col === "stripe_customer_id" && val === "cus_1"));
  }
  {
    const db = fakeDb();
    const { route } = load({ db, event: { type: "invoice.payment_failed", data: { object: { customer: "cus_1" } } } });
    assert.equal((await post(route)).status, 200);
    assert.deepEqual(updateValues(teamUpdate(db)), { plan_status: "past_due" });
  }
  for (const type of ["customer.subscription.deleted", "invoice.payment_failed"]) {
    const db = fakeDb({ "teams:update": { data: null, error: { message: "timeout" } } });
    const { route } = load({ db, event: { type, data: { object: sub() } } });
    assert.equal((await post(route)).status, 500, type);
  }
});

test("other event types are acknowledged and write nothing", async () => {
  const db = fakeDb();
  const { route } = load({ db, event: { type: "invoice.paid", data: { object: {} } } });
  assert.equal((await post(route)).status, 200);
  assert.equal(db.calls.length, 0);
});
