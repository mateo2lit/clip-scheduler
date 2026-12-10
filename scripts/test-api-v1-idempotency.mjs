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
