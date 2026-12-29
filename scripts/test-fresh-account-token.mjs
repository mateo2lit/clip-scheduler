// Run: node --test scripts/test-fresh-account-token.mjs
// TikTok and X replace the refresh token on every renewal, so a renewed token must always be
// saved, by account id, and never over a newer one.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { loadModule, root } from "./harness.mjs";
import { fakeSupabase } from "./fakeSupabase.mjs";
import { freshAccountToken } from "../src/lib/freshAccountToken.ts";
import { isReconnectError, outcomeUnknown } from "../src/lib/postingRules.ts";
import { refreshTikTokTokens } from "../src/lib/tiktok.ts";
import { refreshXTokens } from "../src/lib/x.ts";

const HOUR = 3600_000;
const iso = (ms) => new Date(Date.now() + ms).toISOString();
const setup = (row) => {
  const fake = fakeSupabase({ platform_accounts: [{ id: "a1", access_token: "old", refresh_token: "r1", expiry: iso(-HOUR), ...row }] });
  const db = Object.assign(fake.client, { calls: fake.calls });
  return { db, row: () => fake.tables.platform_accounts[0] };
};
/** Behaves like the platform: each refresh token works once. */
function provider(valid = "r1") {
  const calls = [];
  const refresh = async ({ refreshToken, accessToken, expiresAt }) => {
    if (accessToken && expiresAt && Date.parse(expiresAt) > Date.now()) return { accessToken, refreshToken, expiresAt: new Date(expiresAt) };
    calls.push(refreshToken);
    await new Promise((r) => setTimeout(r, 5));
    if (refreshToken !== valid) throw new Error("invalid refresh token");
    valid = `r${calls.length + 1}`;
    return { accessToken: `new${calls.length}`, refreshToken: valid, expiresAt: new Date(Date.now() + HOUR) };
  };
  return { refresh, calls };
}

test("an expired token is renewed and the new pair saved on the account", async () => {
  const { db, row } = setup();
  const p = provider();
  assert.equal(await freshAccountToken(db, { id: "a1", access_token: "old", refresh_token: "r1" }, p.refresh), "new1");
  assert.equal(row().refresh_token, "r2");
  assert.equal(row().access_token, "new1");
  assert.ok(Date.parse(row().expiry) > Date.now());
});

test("a valid token is used as is, with no write", async () => {
  const { db } = setup({ access_token: "good", expiry: iso(HOUR) });
  const p = provider();
  assert.equal(await freshAccountToken(db, { id: "a1" }, p.refresh), "good");
  assert.equal(p.calls.length, 0);
  assert.ok(!db.calls.some((c) => c.op === "update"));
});

test("two requests at once renew only once", async () => {
  const { db, row } = setup();
  const p = provider();
  const got = await Promise.all([1, 2, 3].map(() => freshAccountToken(db, { id: "a1", refresh_token: "r1" }, p.refresh)));
  assert.deepEqual(got, ["new1", "new1", "new1"]);
  assert.deepEqual(p.calls, ["r1"]);
  assert.equal(row().refresh_token, "r2");
});

test("the row is read again first, so a caller's old copy is never spent", async () => {
  const { db } = setup({ refresh_token: "r9" });
  const p = provider("r9");
  await freshAccountToken(db, { id: "a1", refresh_token: "r1", access_token: "old" }, p.refresh);
  assert.deepEqual(p.calls, ["r9"]);
});

test("when another server renewed first, its token is used", async () => {
  const { db, row } = setup();
  const refresh = async ({ refreshToken, accessToken }) => {
    if (refreshToken === "r1") {
      Object.assign(row(), { access_token: "theirs", refresh_token: "r2", expiry: iso(HOUR) });
      throw new Error("already used");
    }
    return { accessToken, refreshToken, expiresAt: null };
  };
  assert.equal(await freshAccountToken(db, { id: "a1" }, refresh), "theirs");
  assert.equal(row().refresh_token, "r2");
});

test("tokens saved while the renewal was running are not overwritten", async () => {
  const { db, row } = setup();
  const refresh = async () => {
    row().refresh_token = "reconnected";
    return { accessToken: "late", refreshToken: "late-r", expiresAt: new Date() };
  };
  assert.equal(await freshAccountToken(db, { id: "a1" }, refresh), "late");
  assert.equal(row().refresh_token, "reconnected");
});

test("a failed save is tried again", async () => {
  const { db, row } = setup();
  const from = db.from.bind(db);
  let failures = 1;
  const flaky = {
    from(table) {
      const b = from(table);
      return { select: (...a) => b.select(...a), update: (v) => (failures-- > 0
        ? { eq: () => ({ eq: () => ({ select: async () => ({ error: { message: "timeout" } }) }) }) } : b.update(v)) };
    },
  };
  await freshAccountToken(flaky, { id: "a1" }, provider().refresh);
  assert.equal(row().refresh_token, "r2");
});

test("a refused login is reported when there is no newer one", async () => {
  const { db } = setup({ refresh_token: "revoked" });
  await assert.rejects(freshAccountToken(db, { id: "a1" }, provider("other").refresh), /invalid refresh token/);
});

test("analytics and the follower job renew TikTok and X through the helper", () => {
  for (const file of ["src/app/api/analytics/metrics/route.ts", "src/app/api/worker/follower-snapshots/route.ts"]) {
    const code = fs.readFileSync(path.join(root, file), "utf8");
    assert.match(code, /freshToken\(a(cct)?, getTikTokAccessToken(, login)?\)/, file);
    assert.match(code, /freshToken\(a(cct)?, getXAccessToken\)/, file);
  }
});

// ── The avatar route renews TikTok the same way ──

/** A TikTok whose refresh tokens work once, and the avatar route on top of it. */
function avatarWorld({ failFirstSave = false, saveDelay = 0 } = {}) {
  const { db, row } = setup({ provider: "tiktok", avatar_url: null });
  let live = "r1", n = 0, saves = 0;
  const refresh = async ({ refreshToken, accessToken, expiresAt }) => {
    if (Date.parse(expiresAt) > Date.now()) return { accessToken, refreshToken, expiresAt: new Date(expiresAt) };
    if (refreshToken !== live) throw new Error("invalid_grant");
    live = `r${++n + 1}`;
    return { accessToken: `new${n}`, refreshToken: live, expiresAt: new Date(Date.now() + HOUR) };
  };
  const slow = { from(table) {
    const b = db.from(table);
    return { select: (...a) => b.select(...a), update: (v) => {
      const q = b.update(v);
      const chain = { eq: (...a) => (q.eq(...a), chain), select: (...a) => (q.select(...a), chain), then: (res, rej) => (async () => {
        await new Promise((r) => setTimeout(r, saveDelay));
        return failFirstSave && saves++ === 0 ? { error: { message: "timeout" } } : q;
      })().then(res, rej) };
      return chain;
    } };
  } };
  const { exports, requests } = loadModule("src/app/api/avatar-live/route.ts", {
    "next/server": { NextResponse: Response },
    "@/lib/supabaseAdmin": { supabaseAdmin: slow },
    "@/lib/tiktok": { getTikTokAccessToken: refresh },
    "@/lib/freshAccountToken": { freshAccountToken },
    "@/lib/avatarImage": { fetchAvatar: async (url) => ({ ok: url === "https://pic", body: "img", contentType: "image/png" }), avatarHeaders: () => ({}) },
  }, { network: [{ body: { data: { user: { avatar_url: "https://pic" } } } }] });
  return { db, row, refresh, requests, live: () => live, load: () => exports.GET(new Request("https://x.test/api/avatar-live?id=a1")) };
}

test("loading an avatar shows the picture and keeps the renewed TikTok login, even if a save fails once", async () => {
  const w = avatarWorld({ failFirstSave: true });
  const res = await w.load();
  assert.equal(res.status, 200);
  assert.equal(w.requests[0].options.headers.Authorization, "Bearer new1");
  assert.equal(w.row().refresh_token, w.live());
});

test("a post sent while an avatar loads doesn't lose the login", async () => {
  const w = avatarWorld({ saveDelay: 200 });
  const avatar = w.load();
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(await freshAccountToken(w.db, { ...w.row() }, w.refresh), "new1");
  await avatar;
  assert.equal(w.row().refresh_token, w.live());
});

test("a renewal gets 20 seconds, and no answer is neither a reconnect nor a maybe-sent post", async (t) => {
  Object.assign(process.env, { TIKTOK_CLIENT_KEY: "k", TIKTOK_CLIENT_SECRET: "s", SITE_URL: "https://x.test", TWITTER_CLIENT_ID: "i", TWITTER_CLIENT_SECRET: "s" });
  const limits = [];
  const realTimeout = AbortSignal.timeout.bind(AbortSignal);
  t.mock.method(AbortSignal, "timeout", (ms) => (limits.push(ms), realTimeout(5)));
  t.mock.method(globalThis, "fetch", (_url, { signal }) => new Promise((_, reject) => {
    // Keeps the process alive until the (unref'd) timeout signal fires.
    const hold = setInterval(() => {}, 5);
    signal.addEventListener("abort", () => { clearInterval(hold); reject(signal.reason); });
  }));
  for (const [refresh, name] of [[refreshTikTokTokens, "TikTok"], [refreshXTokens, "X"]]) {
    const error = await refresh("r1").then(() => assert.fail("must give up"), (e) => e);
    assert.equal(error.message, `${name} token refresh failed: no answer within 20 seconds`);
    assert.equal(isReconnectError(error.message), false);
    assert.equal(outcomeUnknown(error.message), false);
  }
  assert.deepEqual(limits, [20_000, 20_000]);
});
