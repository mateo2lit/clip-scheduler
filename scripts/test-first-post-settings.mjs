// Run: node --test scripts/test-first-post-settings.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { loadTs } from "./harness.mjs";
import { clearPostConnection, connectionFromPost, postSettingsHref } from "../src/lib/settingsTabs.ts";

const require = createRequire(import.meta.url);
const React = require("react");
const { ConnectedNotice, CurrentPlan, latestConnection } = loadTs("src/components/FirstPostSettings.tsx", { mocks: {
  react: React, "react/jsx-runtime": require("react/jsx-runtime"),
  "next/link": { __esModule: true, default: ({ href, children }) => React.createElement("a", { href }, children) },
  "@phosphor-icons/react/dist/ssr": { CheckCircle: () => null },
} });
const render = (component, props) => require("react-dom/server").renderToStaticMarkup(React.createElement(component, props));
const plan = (over = {}) => render(CurrentPlan, {
  plan: "creator", trial: true, trialEndsAt: "2027-01-03T12:00:00", renewalDate: "2027-02-04T12:00:00", cancelsAt: null,
  amount: 1234, interval: "month", owner: true, busy: false, onManage() {}, ...over,
});

test("the latest connection can be an older account that was reconnected", () => {
  const first = { id: "a", profileName: "My studio", updatedAt: "2026-12-27" };
  const second = { id: "b", label: "My clips", updatedAt: "2026-12-25" };
  assert.equal(latestConnection([first, second]), first);
  assert.equal(latestConnection([second]), second);
  assert.equal(latestConnection([{ ...first, needsReconnect: true }, second]), null);
  assert.equal(latestConnection([]), null);
  assert.equal(latestConnection([{ id: "a" }]), null);
});

test("the success panel points to the saved video when there is one", () => {
  const panel = (hasUpload) => render(ConnectedNotice, { name: "My studio", hasUpload, fromPost: false });
  assert.match(panel(true), /You&#x27;re connected to .*My studio.*href="\/drafts">Continue your post/);
  assert.match(panel(false), /href="\/uploads">Upload a video/);
});

test("the open post reminder survives sign-in and a retry, only in the tab that opened Settings", () => {
  const makeTab = () => {
    const data = new Map();
    return { sessionStorage: {
      getItem: (key) => data.get(key) ?? null,
      setItem: (key, value) => data.set(key, value),
      removeItem: (key) => data.delete(key),
    } };
  };
  const tab = makeTab();
  const start = new URL(postSettingsHref("connected"), "https://clipdash.test").searchParams;
  const callback = new URLSearchParams("connected=youtube");
  assert.equal(postSettingsHref("subscription"), "/settings?tab=subscription");
  assert.equal(connectionFromPost(start, tab), true);
  assert.equal(connectionFromPost(callback, makeTab()), false);
  connectionFromPost(new URLSearchParams("error=expired"), tab);
  const fromPost = connectionFromPost(callback, tab);
  for (const hasUpload of [true, false]) {
    const html = render(ConnectedNotice, { name: "My studio", hasUpload, fromPost });
    assert.match(html, /My studio.*Go back to your post in the other tab/);
    assert.doesNotMatch(html, /href=|<button/);
  }
  clearPostConnection(tab);
  assert.equal(connectionFromPost(callback, tab), false);
  connectionFromPost(start, tab);
  connectionFromPost(new URLSearchParams("tab=connected&from=elsewhere"), tab);
  assert.equal(connectionFromPost(callback, tab), false);
  assert.equal(connectionFromPost(callback, { get sessionStorage() { throw new Error("blocked"); } }), false);
});

test("trial dates and the real charge come before the owner controls", () => {
  assert.doesNotMatch(plan(), /bg-gradient/);
  assert.match(plan(), /text-pretty.*border-white\/15[^>]*>Manage or cancel plan/);
  assert.match(plan(), /Creator plan.*Free trial.*January 3, 2027.*first charge.*\$12\.34.*each month.*Manage or cancel plan.*Upgrade to Team/);
  const yearly = plan({ trial: false, plan: "team", interval: "year", amount: 4200 });
  assert.match(yearly, /Team plan.*renews on February 4, 2027.*\$42 each year/);
  assert.doesNotMatch(yearly, /Upgrade|free trial/i);
  assert.doesNotMatch(plan({ owner: false }), /<button|Upgrade/);
  assert.match(plan({ amount: 0 }), /\$0 each month/);
});

test("partial or unsupported billing data never produces an amount or an assumed billing period", () => {
  for (const over of [{ amount: null }, { interval: null }, { interval: "week" }, { amount: NaN }, { amount: -1 }]) {
    const html = plan(over);
    assert.match(html, /Creator plan.*January 3, 2027/);
    assert.doesNotMatch(html, /\$|month|each year|first charge|price unavailable/i);
  }
});

test("pending cancellation never promises a charge", () => {
  const cancelsAt = "2027-01-02T12:00:00";
  const html = plan({ cancelsAt });
  assert.match(html, /canceled.*January 2, 2027.*Resume plan/);
  assert.doesNotMatch(html, /first charge|renews|\$/);
  assert.match(plan({ owner: false, cancelsAt }), /team owner can resume/);
  assert.doesNotMatch(plan({ owner: false, cancelsAt }), /<button/);
});
