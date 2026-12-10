// Run: node --test scripts/test-api-v1-audit.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { makeDb, loadService, testActor, webActor, plain, T, U, KEY, NOW, iso, id } from "./apiFixtures.mjs";

test("auditEntryFor maps an API actor and a web actor", () => {
  const s = loadService("src/lib/services/audit.ts", makeDb());
  const a = plain(s.auditEntryFor(testActor(), "post_created", "ok", { type: "post_group", id: "g1" }));
  assert.deepEqual(a, { teamId: T.team, userId: U.me, actorKind: "api_key", keyId: KEY.mine, clientId: null, action: "post_created",
    targetType: "post_group", targetId: "g1", outcome: "ok", detail: null, ip: "203.0.113.7", userAgent: "node-test", channel: "rest" });
  const web = plain(s.auditEntryFor(webActor(), "group_approved", "ok"));
  assert.deepEqual([web.actorKind, web.channel], ["web", null]);
  assert.equal(s.auditEntryFor(testActor({ channel: "mcp" }), "post_created", "ok").channel, "mcp");
});

test("audit writes one row and never throws", async () => {
  const db = makeDb();
  const s = loadService("src/lib/services/audit.ts", db);
  await s.audit(s.auditEntryFor(testActor(), "request_denied", "denied", null, "access_paused"));
  assert.deepEqual([db.tables.api_audit_log[0].action, db.tables.api_audit_log[0].detail, db.tables.api_audit_log[0].key_id, db.tables.api_audit_log[0].channel],
    ["request_denied", "access_paused", KEY.mine, "rest"]);
  const broken = { ...db.client, from: () => { throw new Error("db down"); } };
  const s2 = loadService("src/lib/services/audit.ts", { ...db, client: broken });
  await s2.audit(s2.auditEntryFor(testActor(), "post_created", "ok")); // resolves
});

test("listAudit: owners see the team, members only their own, newest first, with key names", async () => {
  const row = (n, user, keyId) => ({ id: id(500 + n), team_id: T.team, user_id: user, actor_kind: "api_key", key_id: keyId, action: "post_created",
    target_type: "post_group", target_id: "g", outcome: "ok", detail: null, channel: n === 3 ? "mcp" : "rest", created_at: iso(NOW - n * 1000) });
  const db = makeDb({ api_keys: [{ id: KEY.mine, team_id: T.team, user_id: U.me, name: "Bot", key_hash: "h" }],
    api_audit_log: [row(1, U.me, KEY.mine), row(2, U.mate, null), row(3, U.me, KEY.mine)] });
  const s = loadService("src/lib/services/audit.ts", db);
  const owner = plain(await s.listAudit(webActor(), { limit: 2 }));
  assert.deepEqual(owner.events.map((e) => e.id), [id(501), id(502)]);
  assert.deepEqual([owner.events[0].key_name, owner.events[0].channel], ["Bot", "rest"]);
  assert.ok(owner.next_cursor);
  assert.equal(plain(await s.listAudit(webActor(), { before: owner.next_cursor })).events[0].channel, "mcp");
  const member = plain(await s.listAudit(webActor({ userId: U.mate, role: "member" }), {}));
  assert.deepEqual(member.events.map((e) => e.id), [id(502)]);
});

test("listAudit pages through events that share a timestamp without skipping or repeating any", async () => {
  const at = iso(NOW - 5000);
  const row = (n, createdAt) => ({ id: id(600 + n), team_id: T.team, user_id: U.me, actor_kind: "web", key_id: null, action: "key_created",
    target_type: "api_key", target_id: "k", outcome: "ok", detail: null, channel: null, created_at: createdAt });
  const db = makeDb({ api_audit_log: [row(1, at), row(2, at), row(3, at), row(4, at), row(5, iso(NOW - 9000)), row(6, iso(NOW - 1000))] });
  const s = loadService("src/lib/services/audit.ts", db);
  const seen = [];
  let before;
  for (let i = 0; i < 10; i++) {
    const page = plain(await s.listAudit(webActor(), { limit: 2, before }));
    seen.push(...page.events.map((e) => e.id));
    if (!page.next_cursor) break;
    before = page.next_cursor;
  }
  assert.deepEqual(seen, [id(606), id(604), id(603), id(602), id(601), id(605)]);
});

test("listAudit: limit 0 or less means 1, a missing or unusable limit means 50, above 100 means 100", async () => {
  const row = (n) => ({ id: id(800 + n), team_id: T.team, user_id: U.me, actor_kind: "web", key_id: null, action: "key_created",
    target_type: "api_key", target_id: "k", outcome: "ok", detail: null, channel: null, created_at: iso(NOW - n * 1000) });
  const db = makeDb({ api_audit_log: Array.from({ length: 120 }, (_, i) => row(i + 1)) });
  const s = loadService("src/lib/services/audit.ts", db);
  const count = async (limit) => plain(await s.listAudit(webActor(), { limit })).events.length;
  assert.deepEqual([await count(0), await count(-3), await count(undefined), await count(Number.NaN), await count(500), await count(7)], [1, 1, 50, 50, 100, 7]);
});

test("listAudit refuses a cursor it did not make", async () => {
  const s = loadService("src/lib/services/audit.ts", makeDb());
  await assert.rejects(s.listAudit(webActor(), { before: "2026-12-09T12:00:00Z" }),
    (e) => e.code === "validation_failed" && e.details.issues[0].path === "before");
});
