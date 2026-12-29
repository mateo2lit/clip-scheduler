// Run: node --test scripts/test-ai-sign-in-pages.mjs
// What the permission page and Settings → Connected apps show and ask, drawn with the real components.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import React from "react";
import * as jsxRuntime from "react/jsx-runtime";
import { renderToStaticMarkup } from "react-dom/server";
import { loadTs, root } from "./harness.mjs";
import { plain } from "./apiFixtures.mjs";

const F = loadTs("src/lib/oauth/accessForm.ts");
const text = loadTs("src/lib/oauth/consentText.ts");
const icons = new Proxy({}, { get: () => () => null });
const mocks = { react: { __esModule: true, default: React, ...React }, "react/jsx-runtime": jsxRuntime, "@phosphor-icons/react/dist/ssr": icons, "@/app/login/supabaseClient": { supabase: {} }, "next/link": { __esModule: true, default: ({ href, children }) => React.createElement("a", { href }, children) } };
const account = (id, over = {}) => ({ id, platform: "bluesky", display_name: `Name ${id}`, available: true, ...over });

test("nothing is chosen for the person: prepare, no account unless there is only one, both boxes un-ticked", () => {
  assert.deepEqual(plain(F.newAccessForm([account("a"), account("b")])), { mode: "prepare", accountIds: [], consent: false, autoConsent: false });
  assert.deepEqual(plain(F.newAccessForm([account("a")])).accountIds, ["a"]);
  assert.deepEqual(plain(F.newAccessForm([account("a", { available: false })])).accountIds, []);
  assert.deepEqual(plain(F.newAccessForm([])).accountIds, []);
});

test("Allow waits for an account, the agreement and, for auto, the second box", () => {
  const form = { mode: "prepare", accountIds: ["a"], consent: true, autoConsent: false };
  assert.equal(F.whatIsMissing(form), null);
  assert.match(F.whatIsMissing({ ...form, accountIds: [] }), /account/);
  assert.match(F.whatIsMissing({ ...form, consent: false }), /agree/);
  assert.match(F.whatIsMissing({ ...form, mode: "auto" }), /without you/);
  assert.equal(F.whatIsMissing({ ...form, mode: "auto", autoConsent: true }), null);
  assert.deepEqual(plain(F.accessBody(form)), { mode: "prepare", account_ids: ["a"], consent: text.AI_CONSENT_VERSION });
  assert.deepEqual(plain(F.accessBody({ ...form, consent: false, mode: "auto", autoConsent: true })), { mode: "auto", account_ids: ["a"], auto_consent: true });
});

test("changing a connection asks again only when the app gets more", () => {
  const before = { mode: "prepare", account_ids: ["a", "b"] };
  const form = (over) => ({ mode: "prepare", accountIds: ["a", "b"], consent: false, autoConsent: false, ...over });
  assert.equal(F.whatIsMissing(form({ accountIds: ["a"] }), before), null);
  assert.equal(F.whatIsMissing(form({ mode: "read" }), before), null);
  assert.match(F.whatIsMissing(form({ accountIds: ["a", "c"] }), before), /agree/);
  assert.match(F.whatIsMissing(form({ mode: "auto" }), before), /without you/);
  assert.equal(F.whatIsMissing(form({ mode: "auto" }), { ...before, mode: "auto" }), null, "already auto");
  assert.deepEqual(plain(F.formForConnection(before, [account("b")])).accountIds, ["b"], "an account that is gone is left out");
});

test("the choices are drawn with nothing ticked but the safe level, and with the agreement in full", () => {
  const { AppAccessFields } = loadTs("src/components/settings/AppAccessFields.tsx", { mocks });
  const accounts = [account("a"), account("b", { platform: "tiktok", available: false })];
  const draw = (form) => renderToStaticMarkup(React.createElement(AppAccessFields, { appName: "Claude <b>", form, setForm() {}, accounts, publishModes: { bluesky: "auto" }, askConsent: true, askAutoConsent: true, idPrefix: "t" }));
  const html = draw(F.newAccessForm(accounts));
  assert.equal((html.match(/checked=""/g) ?? []).length, 1);
  assert.match(html, /value="prepare"[^>]*checked=""|checked=""[^>]*value="prepare"/);
  assert.match(html, /not available for AI apps right now/);
  assert.match(html, /I allow Claude &lt;b&gt; to see the accounts I picked/);
  assert.ok(!html.includes(text.AUTO_CONSENT_TEXT));
  assert.match(text.aiConsentText(null), /^I allow this app to see .* The app handles this data/);
  assert.ok(draw({ ...F.newAccessForm(accounts), mode: "auto" }).includes(text.AUTO_CONSENT_TEXT));
});

test("the error page shows only our own texts", async () => {
  const page = async (OAUTH_SIGN_IN, reason) => {
    const gone = new Error("404");
    const m = loadTs("src/app/oauth/error/page.tsx", { env: { OAUTH_SIGN_IN }, mocks: { ...mocks, "next/navigation": { notFound: () => { throw gone; } } } });
    try { return renderToStaticMarkup(await m.default({ searchParams: Promise.resolve({ reason }) })); } catch (e) { if (e === gone) return null; throw e; }
  };
  const { ERROR_TEXTS } = loadTs("src/lib/oauth/errorTexts.ts");
  for (const [reason, t] of Object.entries(ERROR_TEXTS)) assert.ok((await page("on", reason)).includes(t.title.replaceAll("'", "&#x27;")), reason);
  for (const odd of ["<script>alert(1)</script>", "constructor", "__proto__", ["busy", "x"], undefined]) assert.ok((await page("on", odd)).includes(ERROR_TEXTS.bad_request.title), String(odd));
  assert.equal(await page(undefined, "busy"), null, "switched off: 404");
});

test("the setup steps lead with the address, for all seven apps, and hold no key", () => {
  const steps = plain(loadTs("src/lib/oauth/setupSteps.ts").signInSteps("https://clipdash.test/"));
  assert.deepEqual(steps.map((s) => s.label), ["Claude", "ChatGPT", "Claude Code", "Codex", "Cursor", "VS Code", "Grok"]);
  for (const s of steps) {
    const all = JSON.stringify(s);
    assert.match(all, /https:\/\/clipdash\.test\/api\/mcp/, s.id);
    assert.match(all, /press Allow/, s.id);
    assert.doesNotMatch(all, /cd_live|Bearer|API key/i, s.id);
  }
  assert.deepEqual(JSON.parse(steps.find((s) => s.id === "cursor").code.text), { mcpServers: { clipdash: { url: "https://clipdash.test/api/mcp" } } });
});

test("in Settings the connected apps come first, and only there is the switch for the chat, off until pressed, with what it risks", () => {
  const read = (f) => fs.readFileSync(path.join(root, f), "utf8");
  const tab = read("src/components/settings/ApiAccessTab.tsx");
  assert.ok(tab.indexOf("<ConnectedApps ") > 0 && tab.indexOf("<ConnectedApps ") < tab.indexOf(">API keys</h2>"));
  assert.ok(tab.indexOf("<SignInSetup />") > 0 && tab.indexOf("<SignInSetup />") < tab.indexOf(">API keys</h2>"), "signing in is the first way, the key the other one");
  assert.match(tab, /Or set up an app with an API key/);
  for (const f of ["src/components/settings/ConnectedApps.tsx", "src/components/settings/AppAccessFields.tsx", "src/app/oauth/consent/ConsentClient.tsx"]) {
    const source = read(f);
    if (!f.endsWith("ConnectedApps.tsx")) assert.doesNotMatch(source, /allow_chat_approval|chat_approval/, f);
    assert.doesNotMatch(source, /localStorage|sessionStorage|dangerouslySetInnerHTML|console\./, f);
  }
  const apps = read("src/components/settings/ConnectedApps.tsx");
  assert.match(apps, /c\.chat_approval_possible && state\.list\.can_change && <ChatApprovalSwitch/);
  assert.match(apps, /role="switch" aria-checked=\{on\}/);
  assert.match(apps, /ClipDash can&apos;t tell who presses it, so \{c\.app_name\} could press Approve itself\./);
});

test("Google Analytics is not loaded where someone connects an AI app, nor where the address still holds the request's id", async () => {
  const { analyticsAllowed } = loadTs("src/lib/analyticsPages.ts");
  for (const [path, query] of [["/oauth/consent", "?r=abc"], ["/oauth/error", "?reason=busy"], ["/oauth", ""], ["/login", "?redirect=%2Foauth%2Fconsent%3Fr%3Dabc"], ["/login", "?redirect=/oauth/consent?r=abc"], ["/auth/callback", "?next=%2Foauth%2Fconsent%3Fr%3Dabc"]]) {
    assert.equal(analyticsAllowed(path, query), false, path + query);
  }
  for (const [path, query] of [["/", ""], ["/login", ""], ["/login", "?redirect=%2Fuploads"], ["/es/platforms/youtube", ""], ["/blog/oauth-explained", "?utm_source=x"], ["/oauthor", ""]]) assert.equal(analyticsAllowed(path, query), true, path + query);

  const layout = fs.readFileSync(path.join(root, "src/app/layout.tsx"), "utf8");
  assert.doesNotMatch(layout, /googletagmanager|gtag/, "only through the component that checks the page");
  const component = fs.readFileSync(path.join(root, "src/components/Analytics.tsx"), "utf8");
  assert.ok(component.includes("const allowed = analyticsAllowed(window.location.pathname, window.location.search)"));
  assert.ok(component.includes('setOn(allowed && next === "yes")'));
  assert.ok(component.includes('on && choice === "yes" && <Tags />'));
});

test("the way to the permission page is a new page load, so nothing loaded earlier comes along", () => {
  for (const f of ["src/app/login/LoginClient.tsx", "src/app/auth/callback/page.tsx", "src/app/auth/confirm/page.tsx"]) assert.match(fs.readFileSync(path.join(root, f), "utf8"), /isConsentPath\(\w+\)\) window\.location\.assign\(/, f);
});

test("a password reset disconnects the apps first, and changes nothing in silence when that fails", async () => {
  const make = (answer) => {
    const did = [];
    const m = loadTs("src/lib/oauth/passwordReset.ts", { mocks: { "@/app/login/supabaseClient": { supabase: { auth: {
      getSession: async () => ({ data: { session: { access_token: "t" } } }),
      updateUser: async ({ password }) => { did.push(`password ${password}`); return { error: password === "bad" ? { message: "Password is too weak." } : null }; },
    } } } }, fetch: async (url, init) => { did.push(`disconnect ${url} ${init.method}`); return answer(); } });
    return { did, reset: (...a) => m.resetPassword(...a).then(plain) };
  };
  const ok = () => Response.json({ ok: true, data: { disconnected: 2 } });
  const good = make(ok);
  assert.deepEqual(await good.reset("new"), { ok: true, message: "Password updated. We also disconnected your 2 connected AI apps; connect again when you need them. " });
  assert.deepEqual(good.did, ["disconnect /api/oauth/connections/disconnect-all POST", "password new"]);

  for (const broken of [() => Response.json({ ok: false }, { status: 500 }), () => { throw new Error("offline"); }, () => new Response("nope", { status: 401 })]) {
    const f = make(broken);
    const r = await f.reset("new");
    assert.deepEqual([r.ok, r.canSkip], [false, true]);
    assert.match(r.message, /password has not been changed/i);
    assert.equal(f.did.length, 1, "the password was left alone");
    // Only when the person says so.
    const skipped = await f.reset("new", { skipApps: true });
    assert.equal(skipped.ok, true);
    assert.match(skipped.message, /still connected.*Settings/i);
    assert.equal(f.did.at(-1), "password new");
  }
  const off = make(() => new Response("Not found", { status: 404 }));
  assert.deepEqual(await off.reset("new"), { ok: true, message: "Password updated. " }, "signing in from AI apps is switched off");
  const weak = await make(ok).reset("bad");
  assert.deepEqual([weak.ok, weak.canSkip], [false, false]);
  assert.match(weak.message, /too weak\. .*already disconnected/i);
});
