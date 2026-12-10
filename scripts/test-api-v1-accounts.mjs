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
  assert.deepEqual(out.map((a) => a.id).sort(), [A.bsky, A.x1, A.x2, A.ig, A.fb].sort());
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
  const nf = loadService("src/app/api/v1/[...path]/route.ts", db);
  const r404 = await callRoute(nf.GET, { url: "https://clipdash.test/api/v1/nope" });
  assert.deepEqual([r404.status, r404.body.error.code], [404, "not_found"]);
  assert.match(r404.body.error.message, /GET \/api\/v1\/nope/);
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
