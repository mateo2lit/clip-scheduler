// Run: node --test scripts/test-subscription-state.mjs
// The plan card's price, renewal date and pending cancellation come from the subscription's item.
import test from "node:test";
import assert from "node:assert/strict";
import { pickLiveSubscription, planStatusFor, subscriptionSummary } from "../src/lib/subscriptionState.ts";
import { fakeDb, loadTs, nextServer, teamAuthAs } from "./harness.mjs";

const END = 1_800_000_000;
const endIso = new Date(END * 1000).toISOString();
const yearly = (over = {}) => ({
  id: "sub_1", status: "active", cancel_at: null, cancel_at_period_end: false,
  items: { data: [{ current_period_end: END, price: { unit_amount: 9800, recurring: { interval: "year" } } }] },
  ...over,
});

test("price, interval and renewal date are read from the item", () => {
  assert.deepEqual(subscriptionSummary(yearly()), { currentPeriodEnd: endIso, billingInterval: "year", priceAmount: 9800, cancelsAt: null });
});

test("a missing date does not hide the price", () => {
  const sub = yearly();
  delete sub.items.data[0].current_period_end;
  const s = subscriptionSummary(sub);
  assert.equal(s.currentPeriodEnd, null);
  assert.equal(s.priceAmount, 9800);
});

test("a pending cancellation gives the day access ends", () => {
  assert.equal(subscriptionSummary(yearly({ cancel_at_period_end: true })).cancelsAt, endIso);
  assert.equal(subscriptionSummary(yearly({ cancel_at: END - 86400 })).cancelsAt, new Date((END - 86400) * 1000).toISOString());
  assert.equal(subscriptionSummary(yearly({ status: "canceled", cancel_at: END })).cancelsAt, null);
});

test("statuses and the subscription to keep", () => {
  assert.equal(planStatusFor("unpaid"), "canceled");
  assert.equal(planStatusFor("incomplete_expired"), "inactive");
  assert.equal(pickLiveSubscription([{ status: "canceled" }, { status: "unpaid" }]), null);
  assert.equal(pickLiveSubscription([{ status: "past_due" }, { status: "trialing" }, { status: "active", id: 1 }]).id, 1);
});

async function planApi(retrieve) {
  const { GET } = loadTs("src/app/api/team/plan/route.ts", {
    mocks: {
      "next/server": nextServer,
      "@/lib/supabaseAdmin": { supabaseAdmin: fakeDb({
        teams: () => ({ data: { plan: "creator", plan_status: "active", trial_ends_at: null, stripe_subscription_id: "sub_1" }, error: null }),
        scheduled_posts: () => ({ count: 3 }),
      }) },
      "@/lib/teamAuth": teamAuthAs({ userId: "u", teamId: "t", role: "owner" }),
      "@/lib/stripe": { getStripe: () => ({ subscriptions: { retrieve } }) },
    },
  });
  return (await GET(new Request("https://clipdash.test/api/team/plan"))).json();
}

test("GET /api/team/plan returns the renewal date, price and end date", async () => {
  const json = await planApi(async () => yearly({ cancel_at_period_end: true }));
  assert.equal(json.current_period_end, endIso);
  assert.equal(json.cancels_at, endIso);
  assert.equal(json.billing_interval, "year");
  assert.equal(json.price_amount, 9800);
});

test("GET /api/team/plan still answers when Stripe does not", async () => {
  const json = await planApi(async () => { throw new Error("down"); });
  assert.equal(json.ok, true);
  assert.equal(json.plan_status, "active");
  assert.equal(json.current_period_end, null);
});
