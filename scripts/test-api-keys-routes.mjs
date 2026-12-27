// Run: node --test scripts/test-api-keys-routes.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { callRoute } from "./harness.mjs";
import { makeDb, loadService, T, U, ENV, NOW, iso, id, A } from "./apiFixtures.mjs";
import { AI_CONSENT_VERSION } from "../src/lib/aiConsent.ts";

const teamAuth = (ctx) => ({ "@/lib/teamAuth": { getTeamContext: async () => (ctx ? { ok: true, ctx } : { ok: false, error: Response.json({ ok: false, error: "Missing Authorization token" }, { status: 401 }) }) } });
const owner = { userId: U.me, teamId: T.team, role: "owner" };
const load = (db, rel, ctx = owner, env = ENV) => loadService(rel, db, { env, mocks: teamAuth(ctx) });
const CONSENT = { consent_version: AI_CONSENT_VERSION };
const OFF = { ...ENV, API_ACCESS_TEAM_IDS: "" };

test("create returns the key once (201); list never shows it", async () => {
  const db = makeDb();
  const created = await callRoute(load(db, "src/app/api/api-keys/route.ts").POST, { method: "POST", body: { name: "Bot", mode: "prepare", ...CONSENT } });
  assert.equal(created.status, 201);
  assert.match(created.body.data.key, /^cd_live_/);
  const listed = await callRoute(load(db, "src/app/api/api-keys/route.ts").GET);
  assert.equal(listed.body.data.keys.length, 1);
  assert.ok(!JSON.stringify(listed.body).includes(created.body.data.key));
});

test("bad body is validation_failed; a website login failure keeps the website's shape", async () => {
  const db = makeDb();
  const unticked = await callRoute(load(db, "src/app/api/api-keys/route.ts").POST, { method: "POST", body: { name: "Bot" } });
  assert.deepEqual([unticked.status, unticked.body.error.code, db.tables.api_keys.length], [400, "validation_failed", 0], "no key without the consent box");
  const bad = await callRoute(load(db, "src/app/api/api-keys/route.ts").POST, { method: "POST", body: { name: "", mode: "root" } });
  assert.deepEqual([bad.status, bad.body.error.code], [400, "validation_failed"]);
  const anon = await callRoute(load(db, "src/app/api/api-keys/route.ts", null).GET);
  assert.deepEqual([anon.status, anon.body], [401, { ok: false, error: "Missing Authorization token" }]);
  for (const [rel, method] of [["src/app/api/api-keys/[id]/route.ts", "PATCH"], ["src/app/api/api-keys/[id]/route.ts", "DELETE"], ["src/app/api/api-keys/activity/route.ts", "GET"]]) {
    const r = await callRoute(load(db, rel, null)[method], { method, params: { id: id(999) }, ...(method === "PATCH" ? { body: { name: "n" } } : {}) });
    assert.deepEqual([r.status, r.body], [401, { ok: false, error: "Missing Authorization token" }]);
  }
});

test("flag off: GET says disabled, POST is refused", async () => {
  const db = makeDb();
  assert.equal((await callRoute(load(db, "src/app/api/api-keys/route.ts", owner, OFF).GET)).body.data.enabled, false);
  const res = await callRoute(load(db, "src/app/api/api-keys/route.ts", owner, OFF).POST, { method: "POST", body: { name: "x", ...CONSENT } });
  assert.deepEqual([res.status, res.body.error.code], [403, "api_access_disabled"]);
});

test("PATCH edits your key while the flag is on and is refused while it is off; DELETE always works", async () => {
  const db = makeDb();
  const created = await callRoute(load(db, "src/app/api/api-keys/route.ts").POST, { method: "POST", body: { name: "Bot", ...CONSENT } });
  const keyId = created.body.data.api_key.id;
  const keyRoute = (env) => load(db, "src/app/api/api-keys/[id]/route.ts", owner, env);

  const edited = await callRoute(keyRoute(ENV).PATCH, { method: "PATCH", params: { id: keyId }, body: { name: "Renamed", allowed_account_ids: [A.bsky] } });
  assert.equal(edited.status, 200);
  assert.deepEqual([edited.body.data.name, edited.body.data.allowed_account_ids], ["Renamed", [A.bsky]]);

  const badBody = await callRoute(keyRoute(ENV).PATCH, { method: "PATCH", params: { id: keyId }, body: { mode: "root" } });
  assert.deepEqual([badBody.status, badBody.body.error.code], [400, "validation_failed"]);

  const refused = await callRoute(keyRoute(OFF).PATCH, { method: "PATCH", params: { id: keyId }, body: { mode: "auto" } });
  assert.deepEqual([refused.status, refused.body.error.code], [403, "api_access_disabled"]);
  assert.equal(db.tables.api_keys[0].mode, "prepare");

  const revoked = await callRoute(keyRoute(OFF).DELETE, { method: "DELETE", params: { id: keyId } });
  assert.equal(revoked.status, 200);
  assert.deepEqual([revoked.body.data.id, typeof revoked.body.data.revoked_at], [keyId, "string"]);
  assert.ok(db.tables.api_keys[0].revoked_at);

  const gone = await callRoute(keyRoute(ENV).PATCH, { method: "PATCH", params: { id: keyId }, body: { name: "Again" } });
  assert.deepEqual([gone.status, gone.body.error.code], [404, "api_key_not_found"]);
});

test("revoke through DELETE /api/api-keys/{id}, then the activity shows it", async () => {
  const db = makeDb();
  const created = await callRoute(load(db, "src/app/api/api-keys/route.ts").POST, { method: "POST", body: { name: "Bot", ...CONSENT } });
  const keyId = created.body.data.api_key.id;
  const del = await callRoute(load(db, "src/app/api/api-keys/[id]/route.ts").DELETE, { method: "DELETE", params: { id: keyId } });
  assert.equal(del.status, 200);
  const act = await callRoute(load(db, "src/app/api/api-keys/activity/route.ts").GET);
  assert.deepEqual(act.body.data.events.map((e) => e.action).sort(), ["ai_consent", "key_created", "key_revoked"]); // same clock tick
});

test("activity pages with limit and passes next_cursor back as before, across equal timestamps", async () => {
  const at = iso(NOW - 60_000);
  const ev = (n, createdAt) => ({ id: id(800 + n), team_id: T.team, user_id: U.me, actor_kind: "web", key_id: null, client_id: null,
    action: "key_updated", target_type: "api_key", target_id: id(900 + n), outcome: "ok", detail: null, channel: null, ip: null, user_agent: null, created_at: createdAt });
  const db = makeDb({ api_audit_log: [ev(1, at), ev(2, at), ev(3, at), ev(4, iso(NOW - 120_000)), ev(5, iso(NOW - 180_000))] });
  const route = load(db, "src/app/api/api-keys/activity/route.ts");
  const seen = [];
  let before = null;
  for (let pages = 0; pages < 5; pages++) {
    const url = `https://clipdash.test/api/api-keys/activity?limit=2${before ? `&before=${before}` : ""}`;
    const res = await callRoute(route.GET, { url });
    assert.equal(res.status, 200);
    seen.push(...res.body.data.events.map((e) => e.id));
    before = res.body.data.next_cursor;
    if (!before) break;
  }
  assert.deepEqual(seen, [id(803), id(802), id(801), id(804), id(805)]);

  // An empty ?limit= is the default page size (50), not 1.
  const blank = await callRoute(route.GET, { url: "https://clipdash.test/api/api-keys/activity?limit=&before=" });
  assert.deepEqual([blank.status, blank.body.data.events.length, blank.body.data.next_cursor], [200, 5, null]);

  const bad = await callRoute(route.GET, { url: "https://clipdash.test/api/api-keys/activity?before=2026-12-09T00:00:00Z" });
  assert.deepEqual([bad.status, bad.body.error.code, bad.body.error.details.issues[0].path], [400, "validation_failed", "before"]);
});
