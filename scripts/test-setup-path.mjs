// Run: node --test scripts/test-setup-path.mjs
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import ts from "typescript";
import React from "react";
import * as jsx from "react/jsx-runtime";
import { renderToStaticMarkup } from "react-dom/server";
import { loadTs, root } from "./harness.mjs";

const account = { id: "a", provider: "youtube", profile_name: "Sample Channel", label: "My channel" };
const expired = { id: "b", provider: "youtube", label: "Old channel", needs_reconnect: true };
const trial = { ok: true, plan: "creator", plan_status: "trialing", trial_ends_at: "2027-01-03T12:00:00" };

// Run page effects and click the real controls with a fake browser and local API answers.
function screen(file, { search = "", accounts = [], plan = { ok: true }, signup } = {}) {
  const location = { search, origin: "https://clipdash.test" };
  const params = new URLSearchParams(search);
  const router = { replace(url) { location.href = url; } };
  const calls = [], events = [], slots = [], effects = [], timers = [];
  let i, tree;
  const hooks = {
    useState(init) {
      const k = i++;
      if (!(k in slots)) slots[k] = typeof init === "function" ? init() : init;
      return [slots[k], (v) => { slots[k] = typeof v === "function" ? v(slots[k]) : v; }];
    },
    useRef: (value) => hooks.useState({ current: value })[0],
    useCallback: (fn) => hooks.useState(() => fn)[0],
    useEffect(fn, deps) {
      const k = i++;
      if (slots[k] && deps.every((v, j) => slots[k].deps[j] === v)) return;
      effects.push(() => {
        slots[k]?.cleanup?.();
        slots[k] = { deps, cleanup: fn() };
      });
    },
  };
  const auth = { getSession: async () => ({ data: { session: { access_token: "test" } } }), signUp: async () => signup };
  const mocks = {
    react: hooks, "react/jsx-runtime": jsx,
    "next/navigation": { useRouter: () => router, useSearchParams: () => params },
    "next/link": { __esModule: true, default: "a" },
    "@phosphor-icons/react/dist/ssr": new Proxy({}, { get: (_, name) => () => jsx.jsx("i", { "data-icon": name }) }),
    "../login/supabaseClient": { supabase: { auth } }, "./supabaseClient": { supabase: { auth } },
    "@/lib/funnel": { track: (event) => events.push(event) },
    "@/components/LogoLink": { LogoLink: () => null },
    "@/components/InAppBrowserNotice": { InAppBrowserNotice: ({ children }) => children },
  };
  const source = fs.readFileSync(path.join(root, file), "utf8");
  const code = ts.transpileModule(source, {
    fileName: file, compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
  }).outputText;
  const exports = {};
  vm.runInNewContext(code, {
    exports, URLSearchParams, AbortController, process: { env: {
      NEXT_PUBLIC_STRIPE_CREATOR_PRICE_ID: "monthly", NEXT_PUBLIC_STRIPE_CREATOR_ANNUAL_PRICE_ID: "annual",
    } },
    window: { location, history: { replaceState() {} }, addEventListener() {}, scrollTo() {}, matchMedia: () => ({ matches: true }) },
    setTimeout: (fn) => timers.push(fn), clearTimeout() {},
    require(id) {
      if (Object.hasOwn(mocks, id)) return mocks[id];
      assert.ok(id.startsWith("@/"));
      return loadTs("src/" + id.slice(2) + (id.startsWith("@/components/") ? ".tsx" : ".ts"), { mocks });
    },
    async fetch(url, options = {}) {
      calls.push({ url, body: options.body && JSON.parse(options.body) });
      if (url === "/api/platform-accounts") return Response.json(accounts === null ? { ok: false } : { ok: true, data: accounts });
      if (url === "/api/team/plan") return Response.json(plan);
      if (url === "/api/stripe/checkout") return Response.json({ url: "https://checkout.test" });
      if (url === "/api/onboarding") return Response.json({ completed: false });
      throw new Error("Unexpected request " + url);
    },
  }, { filename: file });

  function render() {
    i = 0;
    tree = exports.default();
    effects.splice(0).forEach((run) => run());
    return renderToStaticMarkup(tree);
  }
  function find(type, label, node = tree) {
    if (!React.isValidElement(node)) return;
    const { children } = node.props;
    if (node.type === type && (!label || node.props["aria-label"] === label || React.Children.toArray(children).some((v) => typeof v === "string" && v.trim() === label))) return node.props;
    return React.Children.toArray(children).map((child) => find(type, label, child)).find(Boolean);
  }
  return {
    calls, events, location, render, find,
    async settle() {
      render();
      await new Promise(setImmediate);
      return render();
    },
    tick() { timers.shift()(); },
  };
}

const setup = (options) => screen("src/app/onboarding/page.tsx", options);
const welcome = (options) => screen("src/app/welcome/page.tsx", options);
const signup = (answer) => screen("src/app/login/LoginClient.tsx", {
  search: "?mode=signup&email=me%40example.test&redirect=/invites", signup: answer,
});

test("email confirmation replaces the form and allows a fresh address", async () => {
  const page = signup({ data: { session: null }, error: null });
  page.render();
  await page.find("form").onSubmit({ preventDefault() {} });
  const html = page.render();
  assert.match(html, /role="status".*Check your email.*me@example\.test.*Open the link to finish setting up your account\./);
  assert.doesNotMatch(html, /<form|Continue with Google|type="password"/);
  page.find("button", "Use a different email").onClick();
  assert.match(page.render(), /<form/);
  assert.equal(page.find("input").value, "");
});

test("a sign-up error keeps the form and an immediate session continues through the sign-in callback", async () => {
  const failed = signup({ error: { message: "Please try again." } });
  failed.render();
  await failed.find("form").onSubmit({ preventDefault() {} });
  assert.match(failed.render(), /role="alert".*Please try again\..*<form/);
  const signedIn = signup({ data: { session: {} }, error: null });
  signedIn.render();
  await signedIn.find("form").onSubmit({ preventDefault() {} });
  assert.equal(signedIn.location.href, "/auth/callback?next=%2Finvites");
});

test("a stale account or callback alone never earns a check, even after skipping Connect", async () => {
  const page = setup({ search: "?connected=youtube", accounts: [expired] });
  const html = await page.settle();
  assert.match(html, /Choose the account you post to most\. You can add more later\./);
  assert.match(html, /<button[^>]*aria-label="Reconnect YouTube \(Old channel\)"[^>]*>.*YouTube.*Old channel.*Reconnect/);
  assert.doesNotMatch(html, /Your account is connected|Connect<span[^>]*> \(done\)/);
  page.find("button", "Choose a plan first").onClick();
  const plans = page.render();
  assert.match(plans, /Choose your plan/);
  assert.doesNotMatch(plans, /\(done\)/);
  await page.find("button", "Skip to dashboard").onClick();
  assert.deepEqual(page.calls.at(-1).body, { platforms: [], skipped: true });
  assert.equal(page.location.href, "/dashboard");
});

test("Bluesky opens the labeled app password form inside setup", async () => {
  const page = setup();
  await page.settle();
  page.find("button", "Connect Bluesky").onClick();
  assert.match(page.render(), /aria-expanded="true".*<form.*Bluesky handle.*App password.*type="password"/);
  page.find("button", "Cancel Bluesky").onClick();
  assert.doesNotMatch(page.render(), /<form/);
});

test("working accounts show real names and a plan button before the remaining choices", async () => {
  const page = setup({ accounts: [account, expired, { id: "c", provider: "tiktok", label: "Clips" }] });
  const html = await page.settle();
  assert.match(html, /Your account is connected.*YouTube.*Sample Channel.*TikTok.*Clips.*Choose a plan.*Connect another account/);
  assert.match(html, /id="platform-choices" hidden/);
  page.find("button", "Connect another account").onClick();
  assert.doesNotMatch(page.render(), /id="platform-choices" hidden/);
  assert.ok(page.find("button", "Reconnect YouTube (Old channel)"));
  assert.ok(page.find("button", "Connect Bluesky"));
  page.find("button", "Choose a plan").onClick();
  assert.match(page.render(), /Connect<span[^>]*> \(done\)/);
});

for (const period of ["annual", "monthly"]) {
  test("checkout cancellation restores the plan step and " + period + " prices", async () => {
    const page = setup({ search: "?step=plan&period=" + period });
    const html = await page.settle();
    assert.equal(page.find("button", period === "annual" ? "Annual" : "Monthly")["aria-pressed"], true);
    assert.match(html, /Creator.*Save 18%.*Start free trial.*Card needed.*Unlimited uploads/);
    assert.match(html, /Team.*Save 17%.*Start free trial.*Card needed.*Everything in Creator/);
    if (period === "annual") {
      assert.match(html, /\$98<\/span>\/year.*About \$8\.17 a month.*We charge \$98 on/);
      assert.match(html, /\$199<\/span>\/year.*About \$16\.58 a month.*We charge \$199 on/);
    } else {
      assert.match(html, /\$9\.99<\/span>\/month.*We charge \$9\.99 on/);
      assert.match(html, /\$19\.99<\/span>\/month.*We charge \$19\.99 on/);
    }
    await page.find("button", "Start free trial for Creator").onClick();
    assert.deepEqual(page.calls.at(-1).body, { priceId: period, returnTo: "onboarding", billingPeriod: period });
  });
}

test("returning customers and missing plan data get separate charge notes and no trial button", async () => {
  for (const plan of [{ ok: true, plan_status: "canceled" }, { ok: false }]) {
    const page = setup({ search: "?step=plan&period=annual", plan });
    const html = await page.settle();
    assert.doesNotMatch(html, /Start free trial|You pay nothing today/);
    assert.match(html, /Continue to checkout/);
    if (plan.ok) assert.match(html, /We charge \$98 today, then every year.*We charge \$199 today, then every year/);
    else assert.match(html, /The checkout shows what you pay today/);
  }
});

test("pending confirmation can be checked again without completing setup early", async () => {
  const plan = { ok: true, plan: "none", plan_status: "inactive" };
  const page = welcome({ plan, accounts: [account] });
  await page.settle();
  for (let i = 1; i < 8; i++) { page.tick(); await page.settle(); }
  const pending = page.render();
  assert.match(pending, /data-icon="Clock".*checking your plan.*Check again/);
  assert.doesNotMatch(pending, /data-icon="Check"|trial ends|\/uploads|gradient/);
  assert.equal(page.find("button", "Check again").disabled, false);
  assert.equal(page.calls.filter((c) => c.url === "/api/onboarding").length, 0);
  assert.deepEqual(page.events, []);
  Object.assign(plan, trial);
  page.find("button", "Check again").onClick();
  const html = await page.settle();
  assert.match(html, /data-icon="Check".*You&#x27;re in!.*Your Creator trial ends January 3\./);
  assert.match(html, /href="\/uploads".*Upload your first video.*Go to dashboard.*Cancel anytime in Settings\./);
  assert.equal(page.calls.filter((c) => c.url === "/api/onboarding").length, 1);
  assert.deepEqual(page.events, ["trial_started"]);
});

test("paid plans ignore old trial dates and only known missing or stale accounts send people to connect", async () => {
  for (const accounts of [[], [expired], null]) {
    const page = welcome({ accounts, plan: { ...trial, plan_status: "active", plan: "team" } });
    const html = await page.settle();
    assert.match(html, /Your Team plan is active\./);
    assert.doesNotMatch(html, /trial|Next steps|canvas/);
    if (accounts) assert.match(html, /Where do you want to post\?.*href="\/settings\?tab=connected".*Connect an account/);
    else assert.match(html, /Upload your first video/);
    assert.deepEqual(page.events, []);
  }
});
