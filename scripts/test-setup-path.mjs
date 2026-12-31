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
function screen(file, { search = "", accounts = [], plan = { ok: true }, signup, resend, platform, cookie = "", tabStrip, onboarding = { completed: false } } = {}) {
  const location = { search, origin: "https://clipdash.test" };
  location.replace = (url) => { location.href = url; };
  let now = Date.now();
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
    useMemo: (fn) => fn(),
    useLayoutEffect: (fn, deps) => hooks.useEffect(fn, deps),
    useEffect(fn, deps) {
      const k = i++;
      if (slots[k] && deps.every((v, j) => slots[k].deps[j] === v)) return;
      effects.push(() => {
        slots[k]?.cleanup?.();
        slots[k] = { deps, cleanup: fn() };
      });
    },
  };
  const auth = {
    getSession: async () => ({ data: { session: { access_token: "test", user: { id: "u" } } } }),
    signUp: async () => signup,
    resend,
  };
  const env = {
    NEXT_PUBLIC_STRIPE_CREATOR_PRICE_ID: "monthly", NEXT_PUBLIC_STRIPE_CREATOR_ANNUAL_PRICE_ID: "annual",
    NEXT_PUBLIC_STRIPE_TEAM_PRICE_ID: "team-monthly", NEXT_PUBLIC_STRIPE_TEAM_ANNUAL_PRICE_ID: "team-annual",
  };
  const mocks = {
    react: hooks, "react/jsx-runtime": {
      ...jsx,
      jsxs(type, props, key) {
        if (tabStrip && type === "aside") {
          props.ref.current = tabStrip;
          tabStrip.onScroll = props.onScroll;
        }
        return jsx.jsxs(type, props, key);
      },
    },
    "next/navigation": { useRouter: () => router, useSearchParams: () => params },
    "next/link": { __esModule: true, default: "a" },
    "@phosphor-icons/react/dist/ssr": new Proxy({}, { get: (_, name) => () => jsx.jsx("i", { "data-icon": name }) }),
    "../login/supabaseClient": { supabase: { auth } }, "./supabaseClient": { supabase: { auth } },
    "@/app/login/supabaseClient": { supabase: { auth } },
    "@/components/AppNav": { AppNav: () => null }, "@/components/Modal": { Modal: () => null },
    "@/lib/signOut": {}, "@/lib/uploadDefaults": { isFirstPost: () => true, readPastPosts: async () => [] },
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
    exports, URLSearchParams, AbortController, process: { env },
    document: { cookie }, sessionStorage: { getItem: () => platform, setItem() {} },
    Date: class extends Date { static now() { return now; } },
    window: { location, history: { replaceState() {} }, addEventListener() {}, scrollTo() {}, matchMedia: () => ({ matches: true }) },
    setTimeout: (fn) => { timers.push(fn); return fn; },
    clearTimeout(fn) { if (timers.includes(fn)) timers.splice(timers.indexOf(fn), 1); },
    require(id) {
      if (Object.hasOwn(mocks, id)) return mocks[id];
      assert.ok(id.startsWith("@/"));
      return loadTs("src/" + id.slice(2) + (id.startsWith("@/components/") ? ".tsx" : ".ts"), { mocks, env });
    },
    async fetch(url, options = {}) {
      calls.push({ url, body: options.body && JSON.parse(options.body) });
      if (url === "/api/platform-accounts") return Response.json(accounts === null ? { ok: false } : { ok: true, data: accounts });
      if (url === "/api/team/plan") return Response.json(plan);
      if (url === "/api/team/me") return Response.json({ ok: true, role: "owner" });
      if (url === "/api/uploads") return Response.json({ ok: true, has_any: true });
      if (url === "/api/auth/youtube/start") return Response.json({ url: "https://connect.test" });
      if (url === "/api/notifications/preferences" || url === "/api/platform-defaults") return Response.json({ ok: true });
      if (url === "/api/stripe/checkout") return Response.json({ url: "https://checkout.test" });
      if (url === "/api/onboarding") return Response.json(onboarding);
      throw new Error("Unexpected request " + url);
    },
  }, { filename: file });

  function render() {
    i = 0;
    tree = exports.default();
    const html = renderToStaticMarkup(tree);
    effects.splice(0).forEach((run) => run());
    return html;
  }
  function find(type, label, node = tree) {
    if (!React.isValidElement(node)) return;
    if (node.type.name === "PlanCards") return find(type, label, node.type(node.props));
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
    tick(ms = 1000) { now += ms; timers.shift()(); },
  };
}

const setup = (options) => screen("src/app/onboarding/page.tsx", options);
const settings = (options) => screen("src/app/settings/page.tsx", options);
const welcome = (options) => screen("src/app/welcome/page.tsx", options);
const signup = (answer, resend) => screen("src/app/login/LoginClient.tsx", {
  search: "?mode=signup&email=me%40example.test&redirect=/invites", signup: answer, resend,
});

test("email confirmation replaces the form and allows a fresh address", async () => {
  const page = signup({ data: { session: null }, error: null });
  page.render();
  await page.find("form").onSubmit({ preventDefault() {} });
  const html = page.render();
  assert.match(html, /role="status".*Check your email.*me@example\.test.*Open the link to finish setting up your account\./);
  assert.match(html, /Can&#x27;t find it\? Check your spam folder\./);
  assert.doesNotMatch(html, /<form|Continue with Google|type="password"/);
  page.find("button", "Use a different email").onClick();
  assert.match(page.render(), /<form/);
  assert.equal(page.find("input").value, "");
});

test("resending keeps the signup redirect and waits a full minute after each send", async () => {
  const sent = [];
  const page = signup({ data: { session: null } }, async (args) => { sent.push(structuredClone(args)); return { error: null }; });
  const resend = () => page.find("button", "Send it again");
  page.render();
  await page.find("form").onSubmit({ preventDefault() {} });
  for (let i = 0; i < 2; i++) {
    assert.match(page.render(), /\(60s\)/);
    assert.equal(resend().disabled, true);
    page.tick(59000);
    page.render();
    await resend().onClick();
    assert.equal(sent.length, i);
    page.tick(1000);
    page.render();
    assert.equal(resend().disabled, false);
    await resend().onClick();
    assert.deepEqual(sent[i], { type: "signup", email: "me@example.test", options: { emailRedirectTo: "https://clipdash.test/auth/callback?next=%2Finvites" } });
  }
  assert.match(page.render(), /We sent another link/);
});

test("resend errors stay on the confirmation screen and do not show raw errors", async () => {
  for (const resend of [async () => ({ error: { message: "internal" } }), async () => { throw Error("internal"); }]) {
    const page = signup({ data: { session: null } }, resend);
    page.render();
    await page.find("form").onSubmit({ preventDefault() {} });
    page.render();
    page.tick(60000);
    page.render();
    await page.find("button", "Send it again").onClick();
    const html = page.render();
    assert.match(html, /Check your email.*couldn&#x27;t send the email/);
    assert.doesNotMatch(html, /internal|<form/);
    assert.equal(page.find("button", "Send it again").disabled, false);
  }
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

test("a paused teammate is sent to the explanation instead of setting up a workspace", async () => {
  const page = setup({ onboarding: { ok: false, code: "team_paused" } });
  await page.settle();
  assert.equal(page.location.href, "/dashboard/paused");
  assert.equal(page.calls.length, 1);
  // The dashboard asks the same route first and must not send them to setup.
  assert.match(fs.readFileSync(path.join(root, "src/app/dashboard/page.tsx"), "utf8"),
    /if \(!onbJson\.completed && onbJson\.code !== "team_paused"\) \{\s*window\.location\.href = "\/onboarding"/);
});

test("a stale account or callback alone never earns a check, even after skipping Connect", async () => {
  const page = setup({ search: "?connected=youtube", accounts: [expired] });
  const html = await page.settle();
  assert.match(html, /Choose the account you post to most\. <span class="block sm:inline">You can add more later\./);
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

test("the active connection stands out and a callback error appears once across both columns", async () => {
  const page = setup({ search: "?error=token_exchange", platform: "youtube" });
  const html = await page.settle();
  assert.match(html, /role="alert" class="col-span-full[^>]*>YouTube returned an error\. Try connecting again\./);
  assert.equal(html.match(/role="alert"/g).length, 1);
  const connecting = page.find("button", "Try again to connect YouTube").onClick();
  assert.doesNotMatch(page.render(), /role="alert"/);
  const active = page.find("button", "Connecting… YouTube");
  assert.equal(active["aria-busy"], true);
  assert.doesNotMatch(active.className, /disabled:opacity/);
  const other = page.find("button", "Connect TikTok");
  assert.equal(other.disabled, true);
  assert.match(other.className, /disabled:opacity/);
  await connecting;
  assert.equal(page.location.href, "https://connect.test");
});

test("working accounts show real names and a plan button before the remaining choices", async () => {
  assert.match(await setup({ accounts: [account] }).settle(), /Your account is connected/);
  const page = setup({ accounts: [account, expired, { id: "c", provider: "tiktok", label: "Clips" }] });
  const html = await page.settle();
  assert.match(html, /Your accounts are connected.*YouTube.*Sample Channel.*TikTok.*Clips.*Choose a plan.*Connect another account/);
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
      assert.match(html, /\$98<\/span>\/year.*About \$8\.17\/month.*We charge \$98 on/);
      assert.match(html, /\$199<\/span>\/year.*About \$16\.58\/month.*We charge \$199 on/);
    } else {
      assert.match(html, /\$9\.99<\/span>\/month.*We charge \$9\.99 on/);
      assert.match(html, /\$19\.99<\/span>\/month.*We charge \$19\.99 on/);
    }
    assert.match(html, /plan-team.*Card needed.*md:hidden.*Creator.*Unlimited uploads.*Team.*Everything in Creator/);
    await page.find("button", "Start free trial for Creator").onClick();
    assert.deepEqual(page.calls.at(-1).body, { priceId: period, returnTo: "onboarding", billingPeriod: period });
  });
}

test("Settings waits for mount, then keeps the callback message and opens the matching tab", async () => {
  const page = settings({ search: "?connected=youtube", accounts: [account] });
  const first = page.render();
  assert.equal(first, settings({}).render());
  assert.doesNotMatch(first, /aria-current="page"|Profile and password|YouTube connected|Reset password/);
  const html = await page.settle();
  assert.match(html, /aria-current="page"[^>]*><div[^>]*>Connected Accounts/);
  assert.match(html, /connected to .*Sample Channel.*Continue your post/);
  assert.doesNotMatch(html, /YouTube connected successfully/);
  assert.deepEqual(page.events, ["connect_done"]);
  assert.equal(page.calls.filter((c) => c.url === "/api/platform-accounts").length, 1);
  const failed = settings({ search: "?error=auth_denied" });
  assert.equal(failed.render(), first);
  assert.match(await failed.settle(), /role="alert".*connection was canceled.*aria-current="page"[^>]*><div[^>]*>Connected Accounts/);
  const back = settings({ search: "?error=expired", cookie: "clip-onboarding=1" });
  await back.settle();
  assert.equal(back.location.href, "/onboarding?error=expired");
  assert.deepEqual(back.events, []);
  const fb = settings({ search: "?connected=facebook&fb_unselected=f", accounts: [{ id: "f", provider: "facebook", label: "My Page" }] });
  fb.render();
  assert.match(await fb.settle(), /Facebook connected, but My Page wasn&#x27;t selected/);
});

test("the selected Settings tab scrolls into view, and only edges with hidden tabs fade", async () => {
  const tabStrip = {
    scrollLeft: 0, clientWidth: 340, scrollWidth: 1100,
    getBoundingClientRect: () => ({ left: 16 }),
    querySelector: (selector) => selector === "[aria-current=page]" && {
      offsetWidth: 100, getBoundingClientRect: () => ({ left: 516 - tabStrip.scrollLeft }),
    },
  };
  const page = settings({ search: "?tab=notifications", tabStrip });
  await page.settle();
  assert.equal(tabStrip.scrollLeft, 380);
  assert.match(page.render(), /to_right,transparent,black_24px,black_calc/, "tabs hidden on both sides");
  tabStrip.scrollLeft = tabStrip.scrollWidth - tabStrip.clientWidth;
  tabStrip.onScroll({ currentTarget: tabStrip });
  assert.match(page.render(), /to_right,transparent,black_24px\)/, "only on the left at the end");
  tabStrip.scrollLeft = 0;
  tabStrip.onScroll({ currentTarget: tabStrip });
  assert.match(page.render(), /to_left,transparent,black_24px\)/, "only on the right at the start");
});

test("Settings shares the plan cards but keeps checkout in Settings", async () => {
  const page = settings({ search: "?checkout=canceled", plan: { ok: true, plan: "none", plan_status: "inactive" } });
  page.render();
  assert.match(await page.settle(), /Checkout was canceled.*aria-current="page"[^>]*><div[^>]*>Subscription.*\$9\.99/);
  page.find("button", "Annual").onClick();
  const html = page.render();
  assert.match(html, /Creator.*\$98<\/span>\/year.*\$8\.17\/month.*Save 18%.*Card needed/);
  assert.match(html, /Team.*\$199<\/span>\/year.*\$16\.58\/month.*Save 17%.*Card needed/);
  await page.find("button", "Start free trial for Team").onClick();
  assert.deepEqual(page.calls.at(-1).body, { priceId: "team-annual" });
});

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
  assert.match(html, /bg-emerald-400\/15.*data-icon="Check".*You&#x27;re in<\/h1>.*Your Creator trial ends January 3\./);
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
