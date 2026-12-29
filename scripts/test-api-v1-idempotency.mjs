// Run: node --test scripts/test-api-v1-idempotency.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { makeDb, loadService, plain, T, NOW, HOUR, iso, id } from "./apiFixtures.mjs";

const scope = { teamId: T.team, actorId: "key:k1" };
const svc = (db) => loadService("src/lib/services/idempotency.ts", db);

test("no key: runs every time", async () => {
  let runs = 0;
  const s = svc(makeDb());
  await s.withIdempotency(scope, null, { a: 1 }, async () => ++runs);
  await s.withIdempotency(scope, undefined, { a: 1 }, async () => ++runs);
  assert.equal(runs, 2);
});

test("replays: same key and same body return the stored result without running again", async () => {
  const db = makeDb();
  let runs = 0;
  const run = async () => ({ group_id: `g${++runs}` });
  const first = plain(await svc(db).withIdempotency(scope, "k-1", { b: 2, a: 1 }, run));
  const second = plain(await svc(db).withIdempotency(scope, "k-1", { a: 1, b: 2 }, run));
  assert.deepEqual([first.replayed, second.replayed, second.result], [false, true, { group_id: "g1" }]);
  assert.equal(runs, 1);
});

test("conflict: same key, different body", async () => {
  const db = makeDb();
  await svc(db).withIdempotency(scope, "k-1", { a: 1 }, async () => ({}));
  await assert.rejects(svc(db).withIdempotency(scope, "k-1", { a: 2 }, async () => ({})), (e) => e.code === "idempotency_conflict" && e.status === 409);
});

test("in progress: the first request with this key hasn't finished", async () => {
  const db = makeDb({ api_idempotency: [{ id: id(950), team_id: T.team, actor_id: "key:k1", key: "k-1", request_hash: "x", status_code: null, response: null, created_at: iso(NOW - 1000) }] });
  // same body → same hash is needed for "in progress"; compute it through the module
  const s = svc(db);
  db.tables.api_idempotency[0].request_hash = s.requestHash({ a: 1 });
  await assert.rejects(s.withIdempotency(scope, "k-1", { a: 1 }, async () => ({})), (e) => e.code === "idempotency_in_progress");
});

test("a failed run frees the key; a key older than 24 hours starts fresh; keys are per actor", async () => {
  const db = makeDb();
  const s = svc(db);
  await assert.rejects(s.withIdempotency(scope, "k-1", { a: 1 }, async () => { throw new Error("cap"); }));
  assert.equal(db.tables.api_idempotency.length, 0);
  await s.withIdempotency(scope, "k-1", { a: 1 }, async () => ({ ok: 1 }));
  db.tables.api_idempotency[0].created_at = iso(NOW - 25 * HOUR);
  assert.equal(plain(await s.withIdempotency(scope, "k-1", { a: 1 }, async () => ({ ok: 2 }))).replayed, false);
  assert.equal(plain(await s.withIdempotency({ ...scope, actorId: "key:k2" }, "k-1", { a: 9 }, async () => ({}))).replayed, false);
});

// ── Fix round 1 ──
const pending = (ageMs, hash) => ({ id: id(951), team_id: T.team, actor_id: "key:k1", key: "k-1", request_hash: hash, status_code: null, response: null, created_at: iso(NOW - ageMs) });
/** Makes api_idempotency calls of one kind fail (`times` times) with a timeout error. */
function failing(db, method, times, error = { code: "57014", message: "timeout" }) {
  const from = db.client.from;
  let left = times;
  const calls = { count: 0 };
  db.client.from = (t) => {
    const q = from(t);
    if (t !== "api_idempotency") return q;
    return new Proxy(q, { get: (target, prop) => (prop === method ? (...args) => {
      calls.count++;
      if (left-- <= 0) return target[prop](...args);
      const chain = { eq: () => chain, select: () => chain, single: async () => ({ data: null, error }), then: (ok) => ok({ data: null, error }) };
      return chain;
    } : target[prop]) });
  };
  return calls;
}

test("a still-running row older than 10 minutes is abandoned: it is replaced and the request runs", async () => {
  const hash = svc(makeDb()).requestHash({ a: 1 });
  const db = makeDb({ api_idempotency: [pending(11 * 60_000, hash)] });
  let runs = 0;
  const out = plain(await svc(db).withIdempotency(scope, "k-1", { a: 1 }, async () => ({ n: ++runs })));
  assert.deepEqual([out.replayed, out.result, runs], [false, { n: 1 }, 1]);
  assert.equal(db.tables.api_idempotency.length, 1);
  assert.deepEqual([db.tables.api_idempotency[0].status_code, db.tables.api_idempotency[0].response], [201, { n: 1 }]);
  assert.notEqual(db.tables.api_idempotency[0].id, id(951));

  const young = makeDb({ api_idempotency: [pending(9 * 60_000, hash)] });
  await assert.rejects(svc(young).withIdempotency(scope, "k-1", { a: 1 }, async () => ({})), (e) => e.code === "idempotency_in_progress");
  assert.equal(young.tables.api_idempotency[0].id, id(951));
});

test("storing the result is retried once; if it still fails the key is freed and the result returned", async () => {
  const db = makeDb();
  const updates = failing(db, "update", 1);
  const out = plain(await svc(db).withIdempotency(scope, "k-1", { a: 1 }, async () => ({ g: 1 })));
  assert.deepEqual([out.result, updates.count, db.tables.api_idempotency[0].status_code], [{ g: 1 }, 2, 201]);

  const db2 = makeDb();
  const updates2 = failing(db2, "update", 2);
  const out2 = plain(await svc(db2).withIdempotency(scope, "k-1", { a: 1 }, async () => ({ g: 2 })));
  assert.deepEqual([out2.result, out2.replayed, updates2.count, db2.tables.api_idempotency.length], [{ g: 2 }, false, 2, 0]);
});

test("a unique clash whose row is already gone answers in progress", async () => {
  const db = makeDb();
  failing(db, "insert", 1, { code: "23505", message: "duplicate key value violates unique constraint" });
  let runs = 0;
  await assert.rejects(svc(db).withIdempotency(scope, "k-1", { a: 1 }, async () => ++runs), (e) => e.code === "idempotency_in_progress");
  assert.equal(runs, 0);
});

test("an Idempotency-Key must be 1 to 255 characters", async () => {
  const s = svc(makeDb());
  for (const key of ["", "k".repeat(256)]) {
    await assert.rejects(s.withIdempotency(scope, key, { a: 1 }, async () => ({})), (e) => e.code === "validation_failed" && e.details.issues[0].path === "Idempotency-Key");
  }
  assert.equal(plain(await s.withIdempotency(scope, "k".repeat(255), { a: 1 }, async () => ({}))).replayed, false);
});
