// Run: node --test scripts/test-oauth-browser-binding.mjs
// A social account may only be connected from the browser, for the user and team, and on the
// platform the attempt was started with. Runs the real start and callback routes of every platform.
import test from "node:test";
import assert from "node:assert/strict";
import nodeCrypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { loadModule, fakeDb, eqArg, teamAuthAs, root } from "./harness.mjs";
import { connectErrorMessage } from "../src/lib/connectMessages.ts";

const require = createRequire(import.meta.url);
const realNextServer = require("next/server");
const SITE = "https://clipdash.test";
const PLATFORMS = ["youtube", "tiktok", "x", "facebook", "instagram", "linkedin", "pinterest", "snapchat"];
const ENV = {
  NODE_ENV: "production", OAUTH_STATE_SECRET: "state-secret", SITE_URL: SITE,
  GOOGLE_CLIENT_ID: "g", GOOGLE_CLIENT_SECRET: "gs", SNAPCHAT_CLIENT_ID: "s", SNAPCHAT_CLIENT_SECRET: "ss",
};

function clock(offsetMs) {
  return class extends Date {
    constructor(...args) { if (args.length) super(...args); else super(Date.now() + offsetMs); }
    static now() { return Date.now() + offsetMs; }
  };
}

const stateLib = (offsetMs = 0) =>
  loadModule("src/lib/oauthState.ts", { "node:crypto": { __esModule: true, default: nodeCrypto } },
    { env: ENV, Date: clock(offsetMs) }).exports;

/** Every config, token exchange and profile lookup answers; the last one used is in `calls`. */
function platformMocks(calls, site = SITE) {
  const cfg = (p) => ({ clientId: "c", clientKey: "c", appId: "c", clientSecret: "s", appSecret: "s", redirectUri: `${site}/api/auth/${p}/callback` });
  class OAuth2 {
    generateAuthUrl({ state }) { return `https://accounts.google.test/auth?${new URLSearchParams({ state })}`; }
    async getToken() { calls.push("exchange"); return { tokens: { access_token: "a", refresh_token: "r" } }; }
    setCredentials() {}
  }
  const exchange = async () => { calls.push("exchange"); return { access_token: "a", refresh_token: "r", expires_in: 60, user_id: "42" }; };
  return {
    googleapis: { google: { auth: { OAuth2 }, youtube: () => ({ channels: { list: async () => ({ data: { items: [{ id: "chan", snippet: { title: "Chan" } }] } }) } }) } },
    "@/lib/tiktok": { getTikTokAuthConfig: () => cfg("tiktok") },
    "@/lib/x": { getXAuthConfig: () => cfg("x") },
    "@/lib/platformVersions": { FACEBOOK_OAUTH_DIALOG: "https://facebook.test/dialog", GRAPH_FACEBOOK: "https://graph.test" },
    "@/lib/facebook": {
      getFacebookAuthConfig: () => cfg("facebook"), exchangeForLongLivedToken: exchange, getFacebookUserId: async () => "fb",
      getFacebookUserPages: async () => [{ id: "p", name: "P", access_token: "t" }], findUnselectedFacebookPages: () => [],
    },
    "@/lib/instagram": {
      getInstagramAuthConfig: () => cfg("instagram"), exchangeCodeForToken: exchange, exchangeForLongLivedToken: exchange,
      getInstagramProfile: async () => ({ id: "ig", username: "ig" }),
    },
    "@/lib/linkedin": { getLinkedInAuthConfig: () => cfg("linkedin"), exchangeCodeForToken: exchange, getLinkedInProfile: async () => ({ sub: "li", name: "L" }) },
    "@/lib/pinterest": { getPinterestAuthConfig: () => cfg("pinterest"), exchangePinterestCode: exchange, getPinterestUser: async () => ({ username: "pin" }) },
  };
}

/** Starts a connection as `ctx`; returns the state sent to the platform and the cookie the browser keeps. */
async function start(platform, { ctx = { userId: "user-1", teamId: "team-1", role: "owner" }, host = "clipdash.test", site = SITE, offsetMs = 0 } = {}) {
  const route = loadModule(`src/app/api/auth/${platform}/start/route.ts`, {
    "next/server": realNextServer, "@/lib/supabaseAdmin": { supabaseAdmin: {} }, "@/lib/teamAuth": teamAuthAs(ctx),
    "@/lib/oauthState": stateLib(offsetMs), ...platformMocks([], site),
  }, { env: { ...ENV, SITE_URL: site } });
  const res = await route.exports.POST(new Request(`https://${host}/api/auth/${platform}/start`, { method: "POST", headers: { host } }));
  const { url } = await res.json();
  const setCookie = res.headers.getSetCookie();
  assert.equal(setCookie.length, 1, `${platform}: one cookie`);
  const params = new URL(url).searchParams;
  return { state: params.get("state"), challenge: params.get("code_challenge"), setCookie: setCookie[0], cookie: setCookie[0].split(";")[0] };
}

/** Comes back from the platform with `state`, in a browser holding `cookie`. */
async function callback(platform, { state, cookie = "", role = "owner", offsetMs = 0, readError = null }) {
  const calls = [];
  const db = fakeDb({
    team_members: () => ({ data: role ? { role } : null, error: null }),
    platform_accounts: (q) => ({ data: null, error: q.ops.includes("upsert") ? null : readError }),
  });
  const token = { access_token: "a", refresh_token: "r", expires_in: 60, open_id: "tt" };
  const inspect = (_url, options) => calls.push(options?.body ? new URLSearchParams(options.body).get("code_verifier") ?? "exchange" : "exchange");
  const route = loadModule(`src/app/api/auth/${platform}/callback/route.ts`, {
    "next/server": realNextServer, "next/headers": { cookies: async () => ({ get: () => undefined }) },
    "@/lib/supabaseAdmin": { supabaseAdmin: db }, "@/lib/teamAuth": teamAuthAs({}),
    "@/lib/oauthState": stateLib(offsetMs), ...platformMocks(calls),
  }, { env: ENV, network: [{ body: token, inspect }, { body: { data: { id: "x1", user: { display_name: "T" }, me: {} } } }] });
  const res = await route.exports.GET(new Request(
    `${SITE}/api/auth/${platform}/callback?${new URLSearchParams({ code: "abc", state })}`, { headers: { cookie } }));
  return {
    location: res.headers.get("location"),
    setCookie: res.headers.getSetCookie(),
    exchanged: calls,
    saved: db.queries.find((q) => q.ops.includes("upsert"))?.payload,
    membership: db.queries.find((q) => q.table === "team_members"),
  };
}

for (const platform of PLATFORMS) {
  test(`${platform}: the browser that started can finish, and the account goes to the team it started from`, async () => {
    const flow = await start(platform, { ctx: { userId: "user-1", teamId: "team-9", role: "admin" } });
    const out = await callback(platform, flow);
    assert.equal(out.location, `${SITE}/settings?connected=${platform}`);
    const saved = [out.saved].flat()[0];
    assert.equal(saved.team_id, "team-9");
    assert.equal(saved.user_id, "user-1");
    assert.equal(eqArg(out.membership, "team_id"), "team-9", "membership is checked in that exact team");
    assert.equal(out.setCookie.length, 1);
    assert.match(out.setCookie[0], /Max-Age=0/);
    assert.ok(out.setCookie[0].startsWith(flow.cookie.split("=")[0] + "="), "the attempt's own cookie is dropped");
  });

  test(`${platform}: a browser without the matching cookie is refused before any code is exchanged`, async () => {
    const flow = await start(platform);
    const other = await start(platform);
    const name = flow.cookie.split("=")[0];
    const wrong = { none: "", another: other.cookie, wrongValue: `${name}=${other.cookie.split("=")[1]}`, empty: `${name}=` };
    for (const [label, cookie] of Object.entries(wrong)) {
      const out = await callback(platform, { state: flow.state, cookie });
      assert.equal(out.location, `${SITE}/settings?error=other_browser`, label);
      assert.deepEqual(out.exchanged, [], label);
      assert.equal(out.saved, undefined, label);
    }
  });

  test(`${platform}: someone who is no longer an owner or admin of that team is refused`, async () => {
    for (const role of ["member", null]) {
      const out = await callback(platform, { ...(await start(platform)), role });
      assert.equal(out.location, `${SITE}/settings?error=no_team`);
      assert.equal(out.saved, undefined);
    }
  });
}

test("the cookie is httpOnly, secure in production, Lax, short-lived and only sent to /api/auth", async () => {
  const { setCookie, state, cookie } = await start("tiktok");
  assert.match(setCookie, /; HttpOnly/i);
  assert.match(setCookie, /; Secure/i);
  assert.match(setCookie, /; SameSite=lax/i);
  assert.match(setCookie, /; Path=\/api\/auth(;|$)/);
  assert.match(setCookie, /; Max-Age=900(;|$)/);
  assert.doesNotMatch(setCookie, /Domain/i);
  const secret = cookie.split("=")[1];
  assert.ok(!state.includes(secret) && !Buffer.from(state.split(".")[0], "base64url").toString().includes(secret), "the secret never travels in the state");
});

test("two connections open in two tabs both finish, in either order", async () => {
  const a = await start("tiktok");
  const b = await start("facebook");
  const both = `${a.cookie}; other=1; ${b.cookie}`;
  assert.match((await callback("facebook", { state: b.state, cookie: both })).location, /connected=facebook/);
  assert.match((await callback("tiktok", { state: a.state, cookie: a.cookie })).location, /connected=tiktok/);
  const first = await start("x");
  const second = await start("x");
  assert.match((await callback("x", { state: first.state, cookie: `${first.cookie}; ${second.cookie}` })).location, /connected=x/);
});

test("TikTok and X get the code_verifier that belongs to the challenge", async () => {
  for (const platform of ["tiktok", "x"]) {
    const flow = await start(platform);
    const out = await callback(platform, flow);
    const [verifier] = out.exchanged;
    assert.match(verifier, /^[\w-]{43,128}$/);
    assert.equal(nodeCrypto.createHash("sha256").update(verifier).digest("base64url"), flow.challenge);
  }
});

test("a changed, expired or other-platform state is refused", async () => {
  const flow = await start("linkedin");
  const [encoded, sig] = flow.state.split(".");
  const payload = JSON.parse(Buffer.from(encoded, "base64url").toString());
  const forged = Buffer.from(JSON.stringify({ ...payload, teamId: "team-2" })).toString("base64url");
  for (const state of [`${forged}.${sig}`, `${encoded}.`, encoded, `${encoded}.${sig}x`, "x.y"]) {
    const out = await callback("linkedin", { state, cookie: flow.cookie });
    assert.equal(out.location, `${SITE}/settings?error=invalid`, state);
    assert.equal(out.saved, undefined);
  }
  assert.equal((await callback("pinterest", flow)).location, `${SITE}/settings?error=invalid`);
  assert.equal((await callback("linkedin", { ...flow, offsetMs: 16 * 60_000 })).location, `${SITE}/settings?error=expired`);
});

test("on an address that can't finish the trip, Connect leads to Settings on the right one", async () => {
  const press = async (platform, origin) => {
    const route = loadModule(`src/app/api/auth/${platform}/start/route.ts`, {
      "next/server": realNextServer, "@/lib/supabaseAdmin": { supabaseAdmin: {} },
      "@/lib/teamAuth": teamAuthAs({ userId: "u", teamId: "t", role: "owner" }), "@/lib/oauthState": stateLib(), ...platformMocks([]),
    }, { env: ENV });
    const res = await route.exports.POST(new Request(`https://proxy.internal/api/auth/${platform}/start`, { method: "POST", headers: origin ? { origin } : {} }));
    return { json: await res.json(), cookies: res.headers.getSetCookie().length };
  };
  for (const platform of PLATFORMS) {
    const { json, cookies } = await press(platform, "https://some-preview.vercel.app");
    assert.deepEqual(json, { ok: true, url: `${SITE}/settings?error=wrong_address` }, platform);
    assert.equal(cookies, 0);
  }
  // The right address, its www name, and a request that doesn't say (a proxy may have renamed the host)
  for (const origin of [SITE, "https://www.clipdash.test", null, "null"]) {
    const { json, cookies } = await press("facebook", origin);
    assert.ok(json.url.startsWith("https://facebook.test/dialog"), String(origin));
    assert.equal(cookies, 1);
  }
});

test("Settings has a message for each refusal", () => {
  const page = fs.readFileSync(path.join(root, "src/app/settings/page.tsx"), "utf8");
  assert.match(page, /connectErrorMessage\(/);
  assert.match(connectErrorMessage("other_browser"), /Finish connecting in the same browser you started in, at clipdash\.org\./);
  assert.match(connectErrorMessage("wrong_address"), /clipdash\.org/);
});

test("apex and www share the cookie; the same host or unrelated hosts don't widen it", async () => {
  const { oauthCookieDomain } = stateLib();
  const cb = "https://clipdash.test/api/auth/x/callback";
  assert.equal(oauthCookieDomain("www.clipdash.test", cb), "clipdash.test");
  assert.equal(oauthCookieDomain("clipdash.test", "https://www.clipdash.test/cb"), "clipdash.test");
  for (const host of ["clipdash.test", "CLIPDASH.test:443", "preview.vercel.app", "evil-clipdash.test", "app.clipdash.test"]) {
    assert.equal(oauthCookieDomain(host, cb), undefined, host);
  }
  assert.equal(oauthCookieDomain("localhost:3000", "http://localhost:3000/cb"), undefined);

  const flow = await start("x", { host: "www.clipdash.test" });
  assert.match(flow.setCookie, /; Domain=clipdash\.test/i);
  const out = await callback("x", flow);
  assert.match(out.location, /connected=x/);
  assert.match(out.setCookie[0], /; Domain=clipdash\.test/i, "dropped on the same domain it was set on");
});

test("an account whose saved login can't be opened can still be connected again", async () => {
  for (const platform of PLATFORMS) {
    const out = await callback(platform, { ...(await start(platform)), readError: { code: "saved_login", message: "Saved login unavailable" } });
    assert.equal(out.location, `${SITE}/settings?connected=${platform}`);
    assert.equal([out.saved].flat()[0].access_token, "a", platform);
  }
});
