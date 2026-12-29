// Run: node --test scripts/test-api-v1-actor.mjs
import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { loadTs, nextServer, callRoute } from "./harness.mjs";
import { makeDb, loadService, plain, T, U, A, KEY, NOW, HOUR, iso, ENV } from "./apiFixtures.mjs";

const RAW = `cd_live_${"A".repeat(43)}`;
const hash = crypto.createHash("sha256").update(RAW).digest("hex");
const keyRow = (over = {}) => ({ id: KEY.mine, team_id: T.team, user_id: U.me, name: "Bot", key_prefix: RAW.slice(0, 12), key_hash: hash,
  mode: "auto", allowed_account_ids: [A.bsky], expires_at: null, last_used_at: null, revoked_at: null, created_at: iso(NOW - 10 * HOUR), ...over });
const req = (auth, ip = "198.51.100.4, 10.0.0.1") => new Request("https://clipdash.test/api/v1/me", { headers: { ...(auth ? { authorization: auth } : {}), "x-forwarded-for": ip, "user-agent": "agent/1" } });
const resolve = (db, auth, env = ENV) => loadService("src/lib/auth/actor.ts", db, { env }).resolveActor(req(auth));
const code = (c, reason) => (e) => e.code === c && (reason === undefined || e.details?.reason === reason);

test("a valid key resolves to its user, team, mode, allow-list and live role and plan", async () => {
  const db = makeDb({ api_keys: [keyRow()] });
  const a = plain(await resolve(db, `Bearer ${RAW}`));
  assert.deepEqual([a.kind, a.userId, a.teamId, a.role, a.keyId, a.mode, a.plan, a.ip, a.userAgent], ["api_key", U.me, T.team, "owner", KEY.mine, "auto", "creator", "198.51.100.4", "agent/1"]);
  assert.deepEqual([a.keyName, a.keyExpiresAt, a.channel], ["Bot", null, "rest"]);
  assert.deepEqual(a.allowedAccountIds, [A.bsky]);
  assert.match(a.requestId, /^[0-9a-f-]{36}$/);
  assert.equal(db.tables.api_keys[0].last_used_at, iso(NOW));
});

test("an empty allow-list stays empty (no accounts); null means all of the user's accounts", async () => {
  const none = plain(await resolve(makeDb({ api_keys: [keyRow({ allowed_account_ids: [] })] }), `Bearer ${RAW}`));
  assert.deepEqual(none.allowedAccountIds, []);
  const all = plain(await resolve(makeDb({ api_keys: [keyRow({ allowed_account_ids: null })] }), `Bearer ${RAW}`));
  assert.equal(all.allowedAccountIds, null);
});

test("last_used_at is written at most once a minute", async () => {
  const db = makeDb({ api_keys: [keyRow({ last_used_at: iso(NOW - 30_000) })] });
  await resolve(db, `Bearer ${RAW}`);
  assert.equal(db.tables.api_keys[0].last_used_at, iso(NOW - 30_000));
});

test("a failed last_used_at write does not fail the request", async () => {
  const db = makeDb({ api_keys: [keyRow()] });
  const from = db.client.from;
  db.client.from = (t) => {
    const q = from(t);
    if (t !== "api_keys") return q;
    return new Proxy(q, { get: (target, prop) => (prop === "update" ? () => ({ eq: () => Promise.reject(new Error("db down")) }) : target[prop]) });
  };
  const a = await resolve(db, `Bearer ${RAW}`);
  assert.equal(a.keyId, KEY.mine);
});

test("missing, website-session and unknown tokens are unauthorized", async () => {
  const db = makeDb({ api_keys: [keyRow()] });
  await assert.rejects(resolve(db, null), code("unauthorized", "missing"));
  await assert.rejects(resolve(db, "Bearer eyJhbGciOiJIUzI1NiJ9.e30.x"), code("unauthorized", "web_session"));
  await assert.rejects(resolve(db, `Bearer cd_live_${"B".repeat(43)}`), code("unauthorized", "invalid"));
  await assert.rejects(resolve(db, "Bearer sk_something_else"), code("unauthorized", "invalid"));
  assert.equal(db.tables.api_audit_log.length, 0);
});

test("a key lookup that errors fails closed", async () => {
  const db = makeDb({ api_keys: [keyRow()] });
  const from = db.client.from;
  db.client.from = (t) => (t === "api_keys" ? { select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: null, error: { message: "timeout" } }) }) }) } : from(t));
  // A plain Error: the route wrapper turns it into internal_error, never into a resolved actor.
  await assert.rejects(resolve(db, `Bearer ${RAW}`), (e) => e.name !== "ApiError" && !String(e.message).includes(hash));
});

test("revoked and expired keys are refused and audit-logged without the key or its hash", async () => {
  const db = makeDb({ api_keys: [keyRow({ revoked_at: iso(NOW - HOUR) })] });
  await assert.rejects(resolve(db, `Bearer ${RAW}`), code("unauthorized", "revoked"));
  const row = db.tables.api_audit_log[0];
  assert.deepEqual([row.action, row.outcome, row.detail, row.key_id, row.team_id, row.user_id, row.actor_kind, row.channel, row.ip],
    ["request_denied", "denied", "key_revoked", KEY.mine, T.team, U.me, "api_key", "rest", "198.51.100.4"]);
  assert.ok(!JSON.stringify(db.tables.api_audit_log).includes(RAW) && !JSON.stringify(db.tables.api_audit_log).includes(hash));
  const db2 = makeDb({ api_keys: [keyRow({ expires_at: iso(NOW - 1) })] });
  await assert.rejects(resolve(db2, `Bearer ${RAW}`), code("unauthorized", "expired"));
  assert.equal(db2.tables.api_audit_log[0].detail, "key_expired");
});

test("the rollout flag gates every request", async () => {
  const db = makeDb({ api_keys: [keyRow()] });
  await assert.rejects(resolve(db, `Bearer ${RAW}`, { ...ENV, API_ACCESS_TEAM_IDS: "" }), code("api_access_disabled"));
  assert.equal(db.tables.api_audit_log[0].detail, "api_access_disabled");
});

test("removed from the team: refused, even though the user still belongs to another team", async () => {
  const db = makeDb({ api_keys: [keyRow()], team_members: [{ team_id: "00000000-0000-4000-8000-000000000002", user_id: U.me, role: "member", joined_at: iso(NOW) }] });
  db.tables.team_members = db.tables.team_members.filter((m) => !(m.team_id === T.team && m.user_id === U.me));
  await assert.rejects(resolve(db, `Bearer ${RAW}`), code("team_access_removed"));
  assert.equal(db.tables.api_audit_log[0].detail, "team_access_removed");
});

test("member of another team: the key acts in its own team, with that team's role", async () => {
  const db = makeDb({ api_keys: [keyRow({ user_id: U.mate })], team_members: [{ team_id: "00000000-0000-4000-8000-000000000002", user_id: U.mate, role: "owner", joined_at: iso(NOW) }] });
  db.tables.teams.find(t=>t.id===T.team).plan = "team";
  const a = plain(await resolve(db, `Bearer ${RAW}`));
  assert.deepEqual([a.teamId, a.role], [T.team, "member"]);
});

test("access paused: refused until the workspace is active again", async () => {
  const db = makeDb({ api_keys: [keyRow()] });
  db.tables.teams[0].plan_status = "canceled";
  await assert.rejects(resolve(db, `Bearer ${RAW}`), code("access_paused"));
  assert.equal(db.tables.api_audit_log[0].detail, "access_paused");
  db.tables.teams[0].plan_status = "trialing";
  await resolve(db, `Bearer ${RAW}`);
});

test("requestMeta, webActorFrom and actorKey", () => {
  const m = loadService("src/lib/auth/actor.ts", makeDb());
  assert.deepEqual(plain(m.requestMeta(req(null), "r1", "mcp")), { ip: "198.51.100.4", userAgent: "agent/1", requestId: "r1", channel: "mcp" });
  assert.deepEqual(plain(m.requestMeta(new Request("https://clipdash.test/"), "r2")), { ip: null, userAgent: null, requestId: "r2" });
  const w = plain(m.webActorFrom(req(null), { userId: U.me, teamId: T.team, role: "admin" }));
  assert.deepEqual([w.kind, w.userId, w.teamId, w.role, w.ip, "channel" in w], ["web", U.me, T.team, "admin", "198.51.100.4", false]);
  assert.match(w.requestId, /^[0-9a-f-]{36}$/);
  assert.equal(m.actorKey({ kind: "api_key", keyId: KEY.mine }), `key:${KEY.mine}`);
});

test("getTeamContext refuses API keys before asking Supabase", async () => {
  const auth = loadTs("src/lib/teamAuth.ts", { mocks: { "next/server": nextServer,
    "@/lib/supabaseAdmin": { supabaseAdmin: { auth: { getUser: () => { throw new Error("must not be called"); } } } } } });
  const out = await auth.getTeamContext(new Request("https://clipdash.test/api/uploads/create", { headers: { authorization: `Bearer ${RAW}` } }));
  assert.equal(out.ok, false);
  assert.equal(out.error.status, 401);
  assert.match((await out.error.json()).error, /API keys work only on \/api\/v1/);
});

// ---- Fix round 1 ----

test("denial audit rows are capped at 10 per key per hour; the 11th denial gets the same error and no row", async () => {
  const db = makeDb({ api_keys: [keyRow({ revoked_at: iso(NOW - HOUR) })] });
  const errors = [];
  for (let i = 0; i < 11; i++) await resolve(db, `Bearer ${RAW}`).catch((e) => errors.push(e));
  assert.equal(errors.length, 11);
  assert.equal(db.tables.api_audit_log.length, 10);
  const shape = (e) => [e.name, e.code, e.status, e.message, JSON.stringify(e.details)];
  assert.deepEqual(shape(errors[10]), shape(errors[0]));
  assert.deepEqual([errors[10].code, errors[10].details.reason], ["unauthorized", "revoked"]);
});

test("denial audit: limiter unavailable → no row, same error", async () => {
  const db = makeDb({ api_keys: [keyRow()] });
  db.tables.teams[0].plan_status = "canceled";
  db.client.rpc = async () => ({ data: null, error: { message: "connection refused" } });
  await assert.rejects(resolve(db, `Bearer ${RAW}`), code("access_paused"));
  db.client.rpc = async () => { throw new Error("network down"); };
  await assert.rejects(resolve(db, `Bearer ${RAW}`), code("access_paused"));
  assert.equal(db.tables.api_audit_log.length, 0);
});

test("an unparseable expires_at counts as expired", async () => {
  const db = makeDb({ api_keys: [keyRow({ expires_at: "not-a-date" })] });
  await assert.rejects(resolve(db, `Bearer ${RAW}`), code("unauthorized", "expired"));
  assert.equal(db.tables.api_audit_log[0].detail, "key_expired");
});

test("last_used_at older than a minute is refreshed", async () => {
  const db = makeDb({ api_keys: [keyRow({ last_used_at: iso(NOW - 61_000) })] });
  await resolve(db, `Bearer ${RAW}`);
  assert.equal(db.tables.api_keys[0].last_used_at, iso(NOW));
});

for (const table of ["team_members", "teams"]) {
  test(`a database error on the ${table} lookup fails closed as internal_error`, async () => {
    const db = makeDb({ api_keys: [keyRow()] });
    const from = db.client.from;
    const broken = { select: () => broken, eq: () => broken, maybeSingle: async () => ({ data: null, error: { code: "57014", message: "timeout" } }) };
    db.client.from = (t) => (t === table ? broken : from(t));
    let resolved = false;
    const { apiRoute } = loadService("src/lib/apiV1/handler.ts", db);
    const res = await callRoute(apiRoute({}, async () => { resolved = true; return { data: {} }; }), { headers: { authorization: `Bearer ${RAW}` } });
    assert.deepEqual([res.status, res.body.error.code, resolved], [500, "internal_error", false]);
    assert.equal(db.tables.api_audit_log.length, 0);
  });
}
