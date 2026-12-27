// Run: node --test scripts/test-getting-started.mjs
// The dashboard checklist, the plan wording and the steps that are recorded.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { callRoute, loadTs, nextServer, root, teamAuthAs } from "./harness.mjs";
import { fakeSupabase } from "./fakeSupabase.mjs";

const require = createRequire(import.meta.url);
const React = require("react");
const read = (f) => fs.readFileSync(path.join(root, f), "utf8").replace(/\r\n/g, "\n");
const { gettingStarted } = loadTs("src/lib/gettingStarted.ts");
const facts = (over = {}) => ({ loading: false, dismissed: false, posted: 0, waiting: 0, accounts: 0, hasUpload: false, canConnect: true, ...over });
const done = (over) => [...gettingStarted(facts(over)).filter((s) => s.done).map((s) => s.key)];

test("the steps follow what is really there", () => {
  assert.deepEqual([...gettingStarted(facts()).map((s) => s.key)], ["connect", "upload", "publish"]);
  assert.deepEqual(done({}), []);
  assert.deepEqual(done({ accounts: 1 }), ["connect"]);
  assert.deepEqual(done({ accounts: 2, hasUpload: true }), ["connect", "upload"]);
  assert.deepEqual(done({ accounts: 1, waiting: 1 }), ["connect", "upload"], "a waiting post has its video");
  const publish = (over) => gettingStarted(facts(over)).find((s) => s.key === "publish");
  assert.equal(publish({ waiting: 1 }).label, "Your post is on its way");
  assert.equal(publish({ waiting: 1 }).hint, "View post");
  assert.equal(publish({ waiting: 1, waitingGroupId: "group" }).href, "/uploads/done?group=group");
  assert.equal(publish({ waiting: 1 }).href, "/scheduled");
  assert.equal(publish({ waiting: 2, waitingGroupId: "group" }).href, "/scheduled");
  assert.equal(publish({ hasUpload: true }).href, "/drafts");
});

test("a failed first post leads to its result even when the video is no longer in Drafts", () => {
  const publish = (over) => gettingStarted(facts({ accounts: 1, failed: 1, failedGroupId: "g/1", ...over })).at(-1);
  assert.equal(publish().label, "Try your post again");
  assert.equal(publish({ hasUpload: true }).href, "/uploads/done?group=g%2F1");
  assert.equal(publish({ failedGroupId: null }).href, "/scheduled");
  assert.equal(publish({ waiting: 1, waitingGroupId: "new" }).label, "Your post is on its way");
  assert.equal(publish({ waiting: 1, waitingGroupId: "g/1" }).label, "Try your post again");
});

test("it is hidden while loading, after a failed load, once closed, and once something is published", () => {
  assert.equal(gettingStarted(facts({ loading: true })), null);
  for (const missing of ["posted", "waiting", "accounts", "hasUpload"]) assert.equal(gettingStarted(facts({ [missing]: null })), null, missing);
  assert.equal(gettingStarted(facts({ dismissed: true })), null);
  assert.equal(gettingStarted(facts({ posted: 1 })), null);
});

test("someone who may not connect accounts is told who can", () => {
  const [connect] = gettingStarted(facts({ canConnect: false }));
  assert.equal(connect.href, null);
  assert.match(connect.hint, /owner or an admin/);
});

test("the dashboard starts with nothing known, so the checklist can't flash", () => {
  const page = read("src/app/dashboard/page.tsx");
  assert.match(page, /useState<number \| null>\(null\);\n\s*const \[hasUpload, setHasUpload\] = useState<boolean \| null>\(null\)/);
  assert.match(page, /setChecklistDismissed\] = useState\(true\)/);
  assert.match(page, /setAccountCount\(json\.data\.filter\(.*!a\.needs_reconnect\)\.length\)/);
  assert.match(page, /Stats row \*\/\}\s*\{!checklist && \([^]*?Views [^]*?Posted[^]*?Scheduled/);
  assert.match(page, /setFailedGroupId\(failedRes\.data\?\.\[0\]\?\.group_id/);
  assert.match(page, /Upload CTA[^]*?!checklist && \([^]*?Upload a new video/);
  assert.match(page, /checklist && card\.count === 0/);
  assert.match(page, /if \(postedRows\?\.length === 0\) \{\n\s*fetch\("\/api\/uploads"/);
});

test("the checklist shows what is done, links to the rest, and says a plan is needed", () => {
  const link = ({ href, children }) => React.createElement("a", { href }, children);
  const { GettingStarted } = loadTs("src/components/GettingStarted.tsx", { mocks: {
    react: React, "react/jsx-runtime": require("react/jsx-runtime"), "next/link": { __esModule: true, default: link },
    "@phosphor-icons/react/dist/ssr": new Proxy({}, { get: () => () => null }),
  } });
  const render = (over, plan = null, isOwner = true) => require("react-dom/server").renderToStaticMarkup(React.createElement(GettingStarted, { steps: gettingStarted(facts(over)), plan, isOwner, onDismiss() {} }));
  const html = render({ accounts: 1 }, "trial");
  assert.doesNotMatch(html, /of 3 done|>\d<\/span>/);
  assert.match(html, /size-2 rounded-full bg-white\/30/);
  assert.match(html, /Connect an account<span[^>]*> \(done\)/);
  assert.doesNotMatch(html, /href="\/settings\?tab=connected"/);
  assert.equal(html.match(/href="\/uploads"/g)?.length, 1, "only the next step links to Uploads");
  assert.equal(html.match(/aria-current="step"/g)?.length, 1);
  assert.doesNotMatch(render({}), /href="\/uploads"/);
  const waiting = render({ accounts: 1, waiting: 1, waitingGroupId: "g1" });
  assert.match(waiting, /href="\/uploads\/done\?group=g1"[^]*Your post is on its way[^]*View post/);
  assert.doesNotMatch(waiting, /Publish it/);
  for (const accounts of [0, 1]) {
    const failed = render({ accounts, failed: 1, failedGroupId: "g1" });
    assert.match(failed, /aria-current="step".*href="\/uploads\/done\?group=g1".*Try your post again/);
    assert.doesNotMatch(failed, /Drafts/);
  }
  assert.match(render({ accounts: 0, waiting: 1 }), /Your post is on its way[^]*View post/);
  assert.match(html, /aria-label="Hide this checklist"/);
  assert.match(html, new RegExp(`Start your ${plans.TRIAL_DAYS}-day free trial`));
  assert.match(render({}, "subscribe"), /Choose a plan/);
  assert.doesNotMatch(render({}), /free trial|Choose a plan/);
  assert.match(render({}, "trial", false), /Ask your team owner/);
  assert.doesNotMatch(render({}, "trial", false), /tab=subscription/);
});

// ── The plan step ────────────────────────────────────────────────────────────

const plans = loadTs("src/lib/plans.ts");
const NOW = new Date(2026, 11, 26, 15, 0);

test("the plan step says a card is needed, how much, and when, for monthly and yearly", () => {
  const note = (plan, period, trial = true) => plans.chargeNote({ plan, period, trial, now: NOW });
  assert.equal(note("creator", "monthly"), "Card needed. You pay nothing today. We charge $9.99 on January 2, 2027, then every month, unless you cancel before then.");
  assert.match(note("creator", "annual"), /\$98 on January 2, 2027, then every year/);
  assert.match(note("team", "monthly"), /\$19\.99 on January 2/);
  assert.match(note("team", "annual"), /\$199 on January 2.*every year/);
  assert.equal(note("team", "monthly", false), "Card needed. We charge $19.99 today, then every month until you cancel.");
  const unsure = note("creator", "monthly", null);
  assert.match(unsure, /New customers get 7 days free/);
  assert.doesNotMatch(unsure, /You pay nothing today/);
});

test("a trial is only promised to a team that never had a subscription", () => {
  const info = (over) => ({ ok: true, plan_status: "inactive", trial_ends_at: null, billing_interval: null, ...over });
  assert.equal(plans.trialAvailable(info()), true);
  for (const over of [{ plan_status: "canceled" }, { trial_ends_at: "2026-01-01" }, { billing_interval: "month" }, { plan_status: "past_due" }]) {
    assert.equal(plans.trialAvailable(info(over)), false, JSON.stringify(over));
  }
  for (const unknown of [null, undefined, { error: "Server error" }]) assert.equal(plans.trialAvailable(unknown), null);
});

test("prices and trial length match the home page and what the checkout asks Stripe for", () => {
  const { PLAN_PRICES } = loadTs("src/lib/planPrices.ts");
  for (const plan of ["creator", "team"]) {
    const { charge: monthly } = plans.planPrice(plan, "monthly");
    const annual = plans.planPrice(plan, "annual");
    const shown = PLAN_PRICES[plan];
    assert.deepEqual([monthly, annual.perMonth, annual.charge], [`$${shown.monthly}`, `$${shown.yearlyPerMonth}`, `$${shown.yearly}`], plan);
  }
  for (const lang of ["en", "es"]) {
    assert.match(read(`src/lib/i18n/messages/${lang}/home.ts`), new RegExp(`${plans.TRIAL_DAYS}[- ](day|d\u00edas)`), `${lang} trial length`);
  }
  assert.match(read("src/app/api/stripe/checkout/route.ts"), /trial_period_days: TRIAL_DAYS/);
  for (const page of ["settings", "onboarding"]) assert.match(read(`src/app/${page}/page.tsx`), /<PlanCards/);
  assert.match(read("src/components/PlanCards.tsx"), /<PlanChargeNote plan=\{key\} period=\{billingPeriod\} trial=\{trial\} \/>/);
});

// ── Onboarding ───────────────────────────────────────────────────────────────

test("onboarding no longer asks for a role, and saving works with and without one", async () => {
  assert.doesNotMatch(read("src/app/onboarding/page.tsx"), /best describes you|setRole|\brole[,:]/);
  assert.match(read("src/app/onboarding/page.tsx"), /Skip to dashboard/);
  for (const body of [{ platforms: ["youtube"], skipped: true }, {}, { role: "creator", platforms: [] }]) {
    const db = fakeSupabase({ teams: [{ id: "t", onboarding_completed_at: null, onboarding_data: null }] });
    const route = loadTs("src/app/api/onboarding/route.ts", { mocks: {
      "next/server": nextServer, "@/lib/supabaseAdmin": { supabaseAdmin: db.client }, "@/lib/teamAuth": teamAuthAs({ teamId: "t", userId: "u", role: "owner" }),
    } });
    const res = await callRoute(route.POST, { method: "POST", body });
    assert.equal(res.status, 200);
    assert.ok(db.tables.teams[0].onboarding_completed_at);
    assert.equal(db.tables.teams[0].onboarding_data.role, body.role);
  }
});

// ── What is recorded ─────────────────────────────────────────────────────────

test("recorded steps carry only listed details that are short plain words or numbers", () => {
  const { safeDetails } = loadTs("src/lib/funnel.ts");
  assert.deepEqual({ ...safeDetails({ platform: "youtube", platform_count: 2, first_post: true }) }, { platform: "youtube", platform_count: 2, first_post: "yes" });
  assert.deepEqual({ ...safeDetails({
    email: "a@b.test", title: "Secret", user_id: "u1", platform: "a@b.test", reason: "Could not find the account of Jane Doe", plan: "11111111-1111-4111-8111-111111111111", app: "x".repeat(40),
  }) }, {});
});

test("recording a step never breaks the page, with or without the tag", () => {
  const { track } = loadTs("src/lib/funnel.ts");
  track("sign_up"); // no window at all
  const calls = [];
  const funnel = (window) => {
    const compiled = require("typescript").transpileModule(read("src/lib/funnel.ts"), { compilerOptions: { module: 1, target: 9 } }).outputText;
    const exports = {};
    new Function("exports", "window", compiled)(exports, window);
    return exports;
  };
  funnel({}).track("sign_up");
  funnel({ gtag() { throw new Error("blocked"); } }).track("sign_up");
  funnel({ gtag: (...a) => calls.push(a) }).track("connect_failed", { platform: "x", reason: "auth_denied" });
  assert.deepEqual(calls, [["event", "connect_failed", { platform: "x", reason: "auth_denied" }]]);
});
