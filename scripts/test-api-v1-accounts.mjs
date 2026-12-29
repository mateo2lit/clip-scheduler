// Run: node --test scripts/test-api-v1-accounts.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { callRoute } from "./harness.mjs";
import { makeDb, loadService, testActor, plain, T, U, A, NOW, HOUR, iso, ENV, id } from "./apiFixtures.mjs";

const accounts = (db, env) => loadService("src/lib/services/accounts.ts", db, env ? { env } : {});
const limits = (db) => loadService("src/lib/services/limits.ts", db);
const row = (n, account, at, status = "scheduled") => ({ id: id(600 + n), team_id: T.team, user_id: U.me, platform_account_id: account,
  provider: "instagram", status, scheduled_for: iso(at), created_at: iso(NOW - HOUR), source: "web" });

test("only accounts this user connected in this team, minus platforms that are off", async () => {
  const out = plain(await accounts(makeDb()).listAccounts(testActor()));
  assert.deepEqual(out.map((a) => a.id).sort(), [A.bsky, A.x1, A.x2, A.ig, A.fb, A.tt, A.tt2, A.pin, A.pin2].sort());
});

test("a platform that is off is named with the true reason, never its account; only when the key could use it", async () => {
  const s = accounts(makeDb());
  const out = plain(await s.accountList(testActor()));
  assert.deepEqual(out.unavailable_platforms.map((u) => u.platform), ["youtube", "linkedin"]);
  assert.match(out.unavailable_platforms[0].reason, /confirm with YouTube/);
  assert.match(out.unavailable_platforms[1].reason, /LinkedIn's approval/);
  assert.ok(!JSON.stringify(out).includes(A.yt) && !JSON.stringify(out).includes("linkedin 33"));
  assert.deepEqual(plain(await s.accountList(testActor({ allowedAccountIds: [A.bsky] }))).unavailable_platforms, []);
  assert.deepEqual(plain(await s.accountList(testActor({ allowedAccountIds: [] }))), { accounts: [], unavailable_platforms: [] });
  await assert.rejects(s.requireActorAccounts(testActor(), [A.yt]), (e) => e.code === "platform_disabled" && e.message.startsWith(out.unavailable_platforms[0].reason));
});

test("Pinterest and LinkedIn accounts get a neutral, numbered name unless the person typed a label", async () => {
  const db = makeDb();
  const at = (aid, over) => Object.assign(db.tables.platform_accounts.find((a) => a.id === aid), over);
  // Connecting stores the platform's name in both columns; the second one was connected first.
  at(A.pin, { profile_name: "jane_real_name", label: "jane_real_name", created_at: "2026-03-02T00:00:00+00:00" });
  at(A.pin2, { profile_name: "second_real_name", label: "Recipes", created_at: "2026-03-01T00:00:00+00:00" });
  at(A.li, { profile_name: "Jane Real", label: "Jane Real" });
  at(A.x1, { profile_name: "@jane", label: "@jane" });
  const s = accounts(db, { ...ENV, API_PREVIEW_TEAM_IDS: T.team });
  const byId = Object.fromEntries(plain(await s.listAccounts(testActor())).map((a) => [a.id, a]));
  assert.deepEqual([byId[A.pin].display_name, byId[A.pin].label], ["Pinterest account 2", null]);
  assert.deepEqual([byId[A.pin2].display_name, byId[A.pin2].label], ["Recipes", "Recipes"]);
  assert.deepEqual([byId[A.li].display_name, byId[A.li].label], ["LinkedIn account 1", null]);
  assert.equal(byId[A.x1].display_name, "@jane", "other platforms keep the profile's name");
  assert.ok(!/real/i.test(JSON.stringify(byId)), "no Pinterest or LinkedIn profile name leaves");
  // A key that may only use one of them sees the same number.
  assert.equal(plain(await s.listAccounts(testActor({ allowedAccountIds: [A.pin] })))[0].display_name, "Pinterest account 2");
});

test("a database without platform_accounts.created_at still lists accounts", async () => {
  const cols = ["id", "provider", "user_id", "team_id", "profile_name", "label", "expiry", "last_reconnect_email_at", "access_token", "refresh_token", "page_access_token"];
  const db = makeDb({}, { columns: { platform_accounts: cols } });
  assert.equal(plain(await accounts(db).loadActorAccounts(testActor())).length, 11);
});

test("preview teams also see YouTube, TikTok, LinkedIn and Pinterest, in approval mode", async () => {
  const out = plain(await accounts(makeDb(), { ...ENV, API_PREVIEW_TEAM_IDS: T.team }).listAccounts(testActor()));
  for (const aid of [A.yt, A.tt, A.tt2, A.li, A.pin, A.pin2]) assert.equal(out.find((a) => a.id === aid).publish_mode, "approval");
});

test("the allow-list narrows the set; Bluesky is auto only for an auto key", async () => {
  const s = accounts(makeDb());
  assert.deepEqual(plain(await s.listAccounts(testActor({ allowedAccountIds: [A.bsky] }))).map((a) => a.id), [A.bsky]);
  assert.equal(plain(await s.listAccounts(testActor({ mode: "auto" }))).find((a) => a.id === A.bsky).publish_mode, "auto");
  assert.equal(plain(await s.listAccounts(testActor())).find((a) => a.id === A.bsky).publish_mode, "approval");
});

test("an empty allow-list reaches no account; null reaches all of this user's own", async () => {
  const s = accounts(makeDb());
  assert.deepEqual(plain(await s.loadActorAccounts(testActor({ allowedAccountIds: [] }))), []);
  assert.deepEqual(plain(await s.listAccounts(testActor({ allowedAccountIds: [] }))), []);
  await assert.rejects(s.requireActorAccounts(testActor({ allowedAccountIds: [] }), [A.bsky]), (e) => e.code === "account_not_allowed");
  const all = plain(await s.loadActorAccounts(testActor())).map((a) => a.id);
  assert.equal(all.length, 11);
  assert.ok(!all.includes(A.mateBsky) && !all.includes(A.foreignBsky));
});

test("no tokens, no avatars: exactly the documented fields", async () => {
  const out = plain(await accounts(makeDb()).listAccounts(testActor()));
  for (const a of out) assert.deepEqual(Object.keys(a).sort(), ["display_name", "id", "label", "needs_reconnect", "platform", "posts_remaining_today", "publish_mode"]);
  assert.ok(!JSON.stringify(out).includes("SECRET"));
});

test("requireActorAccounts refuses teammates', foreign and disabled-platform accounts", async () => {
  const s = accounts(makeDb());
  await assert.rejects(s.requireActorAccounts(testActor(), [A.mateBsky]), (e) => e.code === "account_not_allowed" && e.details.account_id === A.mateBsky);
  await assert.rejects(s.requireActorAccounts(testActor(), [A.foreignBsky]), (e) => e.code === "account_not_allowed");
  await assert.rejects(s.requireActorAccounts(testActor(), [A.yt]), (e) => e.code === "platform_disabled" && /YouTube/.test(e.message));
  await assert.rejects(s.requireActorAccounts(testActor({ allowedAccountIds: [A.x1] }), [A.bsky]), (e) => e.code === "account_not_allowed");
  assert.deepEqual(plain(await s.requireActorAccounts(testActor(), [A.x1, A.bsky])).map((a) => a.id), [A.x1, A.bsky]);
});

test("caps count both 24-hour windows, only counted statuses, only this account", async () => {
  const at = new Date(NOW + 48 * HOUR);
  const before = Array.from({ length: 50 }, (_, i) => row(i, A.ig, at.getTime() - (i + 1) * 60_000));
  const l = limits(makeDb({ scheduled_posts: before }));
  await assert.rejects(l.checkAccountCap({ id: A.ig, provider: "instagram" }, at), (e) => e.code === "cap_reached" && e.details.cap === 50 && e.details.count === 50);
  await l.checkAccountCap({ id: A.ig, provider: "instagram" }, at, [before[0].id]); // 49 after excluding one
  const after = Array.from({ length: 50 }, (_, i) => row(i, A.ig, at.getTime() + (i + 1) * 60_000));
  await assert.rejects(limits(makeDb({ scheduled_posts: after })).checkAccountCap({ id: A.ig, provider: "instagram" }, at), (e) => e.code === "cap_reached");
  const ignored = [...Array.from({ length: 50 }, (_, i) => row(i, A.ig, at.getTime() - 60_000, i % 2 ? "failed" : "draft")),
    ...Array.from({ length: 50 }, (_, i) => row(100 + i, A.fb, at.getTime() - 60_000))];
  await limits(makeDb({ scheduled_posts: ignored })).checkAccountCap({ id: A.ig, provider: "instagram" }, at);
});

test("both window ends are inclusive: a post exactly 24 hours before or after counts", async () => {
  const at = new Date(NOW + 48 * HOUR);
  const t = at.getTime();
  const ig = { id: A.ig, provider: "instagram" };
  const near = (sign) => Array.from({ length: 49 }, (_, i) => row(i, A.ig, t + sign * (i + 1) * 60_000));
  for (const sign of [-1, 1]) {
    const edge = t + sign * 24 * HOUR;
    await assert.rejects(limits(makeDb({ scheduled_posts: [...near(sign), row(99, A.ig, edge)] })).checkAccountCap(ig, at),
      (e) => e.code === "cap_reached" && e.details.count === 50);
    await limits(makeDb({ scheduled_posts: [...near(sign), row(99, A.ig, edge + sign)] })).checkAccountCap(ig, at); // 1 ms outside
    const counts = plain(await limits(makeDb({ scheduled_posts: [row(99, A.ig, edge)] })).capCounts(A.ig, at));
    assert.deepEqual(counts, sign < 0 ? { before: 1, after: 0 } : { before: 0, after: 1 });
  }
  assert.deepEqual(plain(await limits(makeDb({ scheduled_posts: [row(1, A.ig, t)] })).capCounts(A.ig, at)), { before: 1, after: 1 });
});

test("posts_remaining_today = cap minus the busier window", async () => {
  const rows = [row(1, A.bsky, NOW - HOUR), row(2, A.bsky, NOW + HOUR), row(3, A.bsky, NOW + 2 * HOUR), row(4, A.bsky, NOW - HOUR, "failed"), row(5, A.bsky, NOW - 30 * HOUR)];
  const out = plain(await accounts(makeDb({ scheduled_posts: rows })).listAccounts(testActor()));
  assert.equal(out.find((a) => a.id === A.bsky).posts_remaining_today, 48);
});

test("needs_reconnect: a failed nightly refresh, or an expired Meta/LinkedIn/Pinterest token", () => {
  const s = accounts(makeDb());
  const base = { id: "a", user_id: U.me, team_id: T.team, profile_name: null, label: null, expiry: null, last_reconnect_email_at: null };
  assert.equal(s.needsReconnect({ ...base, provider: "instagram", expiry: iso(NOW - 1) }, NOW), true);
  assert.equal(s.needsReconnect({ ...base, provider: "x", expiry: iso(NOW - 1) }, NOW), false);
  assert.equal(s.needsReconnect({ ...base, provider: "bluesky", last_reconnect_email_at: iso(NOW - HOUR) }, NOW), true);
});

test("needs_reconnect: the failed-refresh flag counts only while the token is missing or within 7 days of expiry", () => {
  const s = accounts(makeDb());
  const base = { id: "a", user_id: U.me, team_id: T.team, profile_name: null, label: null, expiry: null, last_reconnect_email_at: null };
  const flagged = { ...base, last_reconnect_email_at: iso(NOW - 10 * 24 * HOUR) };
  for (const provider of ["instagram", "facebook", "linkedin", "pinterest"]) {
    // Reconnected through OAuth: a fresh expiry, the old flag still set.
    assert.equal(s.needsReconnect({ ...flagged, provider, expiry: iso(NOW + 30 * 24 * HOUR) }, NOW), false, provider);
    assert.equal(s.needsReconnect({ ...flagged, provider, expiry: iso(NOW + 7 * 24 * HOUR) }, NOW), false, provider);
    assert.equal(s.needsReconnect({ ...flagged, provider, expiry: iso(NOW + 3 * 24 * HOUR) }, NOW), true, provider);
    assert.equal(s.needsReconnect({ ...flagged, provider, expiry: null }, NOW), true, provider);
    assert.equal(s.needsReconnect({ ...flagged, provider, expiry: "not a date" }, NOW), true, provider);
    // No flag: only a past expiry.
    assert.equal(s.needsReconnect({ ...base, provider, expiry: iso(NOW - 1) }, NOW), true, provider);
    assert.equal(s.needsReconnect({ ...base, provider, expiry: iso(NOW) }, NOW), true, provider);
    assert.equal(s.needsReconnect({ ...base, provider, expiry: iso(NOW + 1) }, NOW), false, provider);
    assert.equal(s.needsReconnect({ ...base, provider, expiry: null }, NOW), false, provider);
    assert.equal(s.needsReconnect({ ...base, provider, expiry: "not a date" }, NOW), false, provider);
  }
  // X: short-lived token, refreshed nightly; Bluesky: expiry cleared to null; YouTube/TikTok: never flagged.
  assert.equal(s.needsReconnect({ ...flagged, provider: "x", expiry: iso(NOW + 2 * HOUR) }, NOW), true);
  assert.equal(s.needsReconnect({ ...base, provider: "x", expiry: iso(NOW - HOUR) }, NOW), false);
  assert.equal(s.needsReconnect({ ...flagged, provider: "bluesky" }, NOW), true);
  assert.equal(s.needsReconnect({ ...base, provider: "bluesky" }, NOW), false);
  assert.equal(s.needsReconnect({ ...base, provider: "youtube", expiry: iso(NOW - HOUR) }, NOW), false);
  assert.equal(s.needsReconnect({ ...base, provider: "tiktok", expiry: iso(NOW - HOUR) }, NOW), false);
});

test("accounts come back sorted by platform, then display name, then id", async () => {
  const extra = (aid, label) => ({ id: aid, provider: "x", user_id: U.me, team_id: T.team, profile_name: null, label,
    expiry: null, last_reconnect_email_at: null, access_token: "SECRET-ACCESS", refresh_token: null, page_access_token: null });
  const db = makeDb({ platform_accounts: [extra(id(36), "Alpha"), extra(id(35), "Alpha")] });
  const out = plain(await accounts(db).listAccounts(testActor()));
  assert.deepEqual(out.map((a) => a.id), [A.bsky, A.fb, A.ig, A.pin, A.pin2, A.tt, A.tt2, id(35), id(36), A.x1, A.x2]);
});

test("GET /api/v1/me and an unknown path", async () => {
  const db = makeDb({ upload_tickets: [{ id: id(700), team_id: T.team, user_id: U.me, status: "pending", declared_size: 5_000_000, created_at: iso(NOW - HOUR) }] });
  const actorMock = { "@/lib/auth/actor": { resolveActor: async () => testActor(), actorKey: (a) => `key:${a.keyId}`, requestMeta: () => ({ ip: null, userAgent: null, requestId: "r" }) } };
  const me = loadService("src/app/api/v1/me/route.ts", db, { mocks: actorMock });
  const res = await callRoute(me.GET);
  assert.equal(res.status, 200);
  assert.deepEqual([res.body.data.team.name, res.body.data.storage.used_bytes, res.body.data.storage.reserved_bytes], ["Studio", 10_000_000, 5_000_000]);
  assert.equal(res.body.data.storage.limit_bytes, 25 * 1024 ** 3);
  assert.equal(res.body.data.limits.posts_per_day, 200);
  assert.ok(!("plan" in res.body.data) && !/plan/i.test(JSON.stringify(res.body.data)));
  const nf = loadService("src/app/api/v1/[[...path]]/route.ts", db);
  const r404 = await callRoute(nf.GET, { url: "https://clipdash.test/api/v1/nope" });
  assert.deepEqual([r404.status, r404.body.error.code], [404, "not_found"]);
  assert.match(r404.body.error.message, /GET \/api\/v1\/nope/);
  const bare = await callRoute(nf.POST, { method: "POST", url: "https://clipdash.test/api/v1" });
  assert.deepEqual([bare.status, bare.body.error.code], [404, "not_found"]);
  assert.match(bare.body.error.message, /POST \/api\/v1\b/);
});

test("Next.js routing: the optional catch-all is the only one under /api/v1 and never shadows a real route", async () => {
  const fs = await import("node:fs");
  const path = await import("node:path");
  const { createRequire } = await import("node:module");
  const require = createRequire(import.meta.url);
  const { getSortedRoutes } = require("next/dist/shared/lib/router/utils/sorted-routes");
  const { getRouteRegex } = require("next/dist/shared/lib/router/utils/route-regex");
  const { fileURLToPath } = await import("node:url");
  const appDir = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "src", "app");
  const routes = [];
  const walk = (dir) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) walk(p);
      else if (e.name === "route.ts") routes.push("/" + path.relative(appDir, dir).split(path.sep).filter((s) => !/^\(.*\)$/.test(s)).join("/"));
    }
  };
  walk(path.join(appDir, "api"));
  const sorted = getSortedRoutes(routes); // throws on conflicting dynamic segments (e.g. [...path] next to [[...path]])
  assert.deepEqual(routes.filter((r) => r.startsWith("/api/v1") && r.includes("...")), ["/api/v1/[[...path]]"]);
  const match = (url) => sorted.find((r) => getRouteRegex(r).re.test(url));
  assert.equal(match("/api/v1/me"), "/api/v1/me");
  assert.equal(match("/api/v1/accounts"), "/api/v1/accounts");
  assert.equal(match("/api/v1"), "/api/v1/[[...path]]");
  assert.equal(match("/api/v1/nope/deeper"), "/api/v1/[[...path]]");
});

test("GET /api/v1/accounts lists the key's accounts", async () => {
  const db = makeDb();
  const actorMock = { "@/lib/auth/actor": { resolveActor: async () => testActor({ allowedAccountIds: [A.x1] }), actorKey: (a) => `key:${a.keyId}`, requestMeta: () => ({ ip: null, userAgent: null, requestId: "r" }) } };
  const route = loadService("src/app/api/v1/accounts/route.ts", db, { mocks: actorMock });
  const res = await callRoute(route.GET);
  assert.equal(res.status, 200);
  assert.deepEqual(res.body.data.accounts.map((a) => [a.id, a.platform, a.display_name, a.publish_mode]), [[A.x1, "x", `x ${A.x1.slice(-2)}`, "approval"]]);
  assert.ok(res.headers.get("x-ratelimit-limit"));
});
