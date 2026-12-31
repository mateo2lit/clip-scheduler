// Run: node --test scripts/test-platform-revoke.mjs
// Disconnecting TikTok or X, or deleting the Clip Dash account, also ends the access at the platform.
// It never blocks the disconnect, and never touches a login another connection still uses.
import test from "node:test";
import assert from "node:assert/strict";
import { loadTs, callRoute, nextServer, teamAuthAs } from "./harness.mjs";
import { fakeSupabase } from "./fakeSupabase.mjs";
import { protectLogins } from "../src/lib/socialLogins.ts";

const HOUR = 3600_000;
const account = (over) => ({ id: "a1", provider: "tiktok", team_id: "t", user_id: "u", platform_user_id: "open-1",
  access_token: "secret-access", refresh_token: "secret-refresh", expiry: new Date(Date.now() + HOUR).toISOString(), ...over });
const env = { TIKTOK_CLIENT_KEY: "key", TIKTOK_CLIENT_SECRET: "sec", SITE_URL: "https://clipdash.test", X_CLIENT_ID: "id", X_CLIENT_SECRET: "xsec" };

async function disconnect(accounts, { answer = async () => new Response(""), breakCheck = false, env: envOver = env, query = "id=a1" } = {}) {
  const fake = fakeSupabase({ platform_accounts: accounts, scheduled_posts: [] });
  // Answers any further filter with itself and fails when awaited
  const failed = new Proxy({}, { get: (_, p) => (p === "then" ? (resolve) => resolve({ data: null, error: { message: "timeout" } }) : () => failed) });
  const client = { ...fake.client, from(table) {
    const q = fake.client.from(table);
    if (!breakCheck || table !== "platform_accounts") return q;
    // Only the "is this login used elsewhere" query uses not()
    const wrap = (inner) => new Proxy(inner, { get: (t, p) => (p === "not" ? () => failed
      : p === "then" ? t.then : (...a) => wrap(t[p](...a))) });
    return wrap(q);
  } };
  const sent = [], logs = [];
  const log = (...a) => logs.push(a.join(" "));
  const route = loadTs("src/app/api/platform-accounts/route.ts", {
    env: envOver, console: { error: log, warn: log, log() {}, info() {} },
    mocks: { "next/server": nextServer, "@/lib/supabaseAdmin": { supabaseAdmin: client }, "./supabaseAdmin": { supabaseAdmin: client },
      "@/lib/teamAuth": teamAuthAs({ teamId: "t", userId: "u", role: "owner" }) },
    fetch: async (url, options) => {
      sent.push({ url: String(url), headers: options.headers, body: Object.fromEntries(new URLSearchParams(String(options.body))),
        rowsLeft: fake.tables.platform_accounts.length });
      return answer(String(url), options);
    },
  });
  const res = await callRoute(route.DELETE, { method: "DELETE", url: `https://clipdash.test/api/platform-accounts?${query}` });
  assert.ok(!logs.some((l) => /secret|sec\b/.test(l)), logs.join("\n"));
  return { res, sent, logs, left: fake.tables.platform_accounts.map((a) => a.id) };
}

test("TikTok: the access token is revoked before the row goes", async () => {
  const r = await disconnect([account()]);
  assert.equal(r.res.status, 200);
  assert.deepEqual(r.left, []);
  assert.equal(r.sent.length, 1);
  assert.equal(r.sent[0].url, "https://open.tiktokapis.com/v2/oauth/revoke/");
  assert.deepEqual(r.sent[0].body, { client_key: "key", client_secret: "sec", token: "secret-access" });
  assert.equal(r.sent[0].rowsLeft, 1);
});

test("TikTok: an expired access token is renewed first, because only a valid one can be revoked", async () => {
  const r = await disconnect([account({ expiry: new Date(Date.now() - HOUR).toISOString() })], {
    answer: async (url) => (url.endsWith("/oauth/token/") ? Response.json({ access_token: "secret-new", refresh_token: "secret-r2", expires_in: 86400, open_id: "open-1" }) : new Response("{}")),
  });
  assert.deepEqual(r.sent.map((s) => new URL(s.url).pathname), ["/v2/oauth/token/", "/v2/oauth/revoke/"]);
  assert.equal(r.sent[1].body.token, "secret-new");
  assert.deepEqual(r.left, []);
});

test("X: both tokens are revoked with the app's own credentials", async () => {
  const r = await disconnect([account({ provider: "x" })]);
  assert.deepEqual(r.sent.map((s) => s.url), Array(2).fill("https://api.x.com/2/oauth2/revoke"));
  assert.deepEqual(r.sent.map((s) => s.body.token), ["secret-refresh", "secret-access"]);
  assert.equal(r.sent[0].headers.Authorization, `Basic ${Buffer.from("id:xsec").toString("base64")}`);
  assert.deepEqual(r.left, []);
});

test("a login that another row uses, or may use, is not revoked", async () => {
  for (const provider of ["tiktok", "x"]) {
    const shared = await disconnect([account({ provider }), account({ provider, id: "a2", team_id: "t2" })]);
    assert.equal(shared.sent.length, 0, provider);
    assert.deepEqual(shared.left, ["a2"]);
    const unknown = await disconnect([account({ provider, platform_user_id: null })]);
    assert.equal(unknown.sent.length, 0);
    assert.deepEqual(unknown.left, []);
    const unread = await disconnect([account({ provider })], { breakCheck: true });
    assert.equal(unread.sent.length, 0);
    assert.deepEqual(unread.left, []);
    const unnamed = (user_id) => account({ provider, id: "a2", team_id: "t2", platform_user_id: null, user_id });
    const maybe = await disconnect([account({ provider }), unnamed("u")]);
    assert.equal(maybe.sent.length, 0, "the same person's row without a login id may be this login");
    assert.deepEqual(maybe.left, ["a2"]);
    assert.ok((await disconnect([account({ provider }), unnamed("someone else")])).sent.length > 0);
    const other = await disconnect([account({ provider }), account({ provider, id: "a2", team_id: "t2", platform_user_id: "open-2" })]);
    assert.ok(other.sent.length > 0, "a different login doesn't matter");
  }
});

test("a refusal, an outage or missing settings never block the disconnect", async () => {
  for (const provider of ["tiktok", "x"]) {
    for (const opts of [
      { answer: async () => new Response("no", { status: 400 }) },
      { answer: async () => Response.json({ error: "invalid_request", error_description: "secret-access" }) },
      { answer: async () => { throw new Error("fetch failed for secret-access"); } },
      { env: {} },
    ]) {
      const r = await disconnect([account({ provider })], opts);
      assert.equal(r.res.status, 200);
      assert.deepEqual(r.left, []);
      assert.ok(r.logs.some((l) => l.startsWith(`[revoke] ${provider} failed`)), r.logs.join());
    }
  }
});

test("YouTube: a login stays while the same person has another channel connected in any team", async () => {
  const yt = (over) => account({ provider: "youtube", platform_user_id: "UC1", ...over });
  const google = (r) => r.sent.filter((s) => s.url.startsWith("https://oauth2.googleapis.com/revoke")).length;
  const kept = await disconnect([yt(), yt({ id: "a2", team_id: "t2", platform_user_id: "UC2" })]);
  assert.equal(google(kept), 0);
  assert.deepEqual(kept.left, ["a2"]);
  assert.equal(google(await disconnect([yt(), yt({ id: "a2", team_id: "t2", platform_user_id: "UC2", user_id: "someone else" })])), 1);
  assert.equal(google(await disconnect([yt()])), 1);
});

test("platforms without a call for one connection are left alone", async () => {
  for (const provider of ["facebook", "instagram", "linkedin", "pinterest", "bluesky"]) {
    const r = await disconnect([account({ provider })]);
    assert.equal(r.sent.length, 0, provider);
    assert.deepEqual(r.left, []);
  }
});

test("an account whose saved login can't be opened still shows in Settings and can be disconnected", async () => {
  const sealed = account({ refresh_token: "cdlogin:v1:other-key", access_token: "cdlogin:v1:other-key" });
  const fake = fakeSupabase({ platform_accounts: [sealed], scheduled_posts: [] });
  const supabaseAdmin = protectLogins(fake.client, {});
  const route = loadTs("src/app/api/platform-accounts/route.ts", {
    env, mocks: { "next/server": nextServer, "@/lib/supabaseAdmin": { supabaseAdmin }, "./supabaseAdmin": { supabaseAdmin },
      "@/lib/teamAuth": teamAuthAs({ teamId: "t", userId: "u", role: "owner" }) },
  });
  const url = "https://clipdash.test/api/platform-accounts";
  const list = await callRoute(route.GET, { url });
  assert.deepEqual(list.body.data.map((a) => a.id), ["a1"]);
  assert.equal((await callRoute(route.DELETE, { method: "DELETE", url: `${url}?id=a1` })).status, 200);
  assert.deepEqual(fake.tables.platform_accounts, []);
});
