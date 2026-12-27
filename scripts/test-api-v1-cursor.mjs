// Run: node --test scripts/test-api-v1-cursor.mjs
// The shared keyset paging helper (src/lib/apiV1/cursor.ts) used by the audit log, uploads and posts lists.
import test from "node:test";
import assert from "node:assert/strict";
import { makeDb, loadService, plain, T, NOW, iso, id } from "./apiFixtures.mjs";

const helper = (db) => loadService("src/lib/apiV1/cursor.ts", db);
const row = (n, createdAt, team = T.team) => ({ id: id(700 + n), team_id: team, user_id: null, actor_kind: "system", key_id: null,
  action: "group_expired", target_type: null, target_id: null, outcome: "ok", detail: null, channel: null, created_at: createdAt });

async function allPages(db, limit) {
  const { keysetPage } = helper(db);
  const base = () => db.client.from("api_audit_log").select("id, created_at").eq("team_id", T.team);
  const pages = [];
  let cursor = null;
  for (let i = 0; i < 20; i++) {
    const page = await keysetPage(base, { limit, cursor });
    pages.push(page.rows.map((r) => r.id));
    if (!page.next_cursor) return pages;
    cursor = page.next_cursor;
  }
  throw new Error("paging did not end");
}

test("pages run newest first, ties broken by id, with no row skipped or repeated", async () => {
  const tie = iso(NOW - 2000);
  const db = makeDb({ api_audit_log: [
    row(1, tie), row(2, tie), row(3, tie), row(4, tie), row(5, tie),
    row(6, iso(NOW - 1000)), row(7, iso(NOW - 3000)), row(8, iso(NOW - 3000)), row(9, iso(NOW), T.otherTeam),
  ] });
  const order = [id(706), id(705), id(704), id(703), id(702), id(701), id(708), id(707)];
  for (const limit of [1, 2, 3, 7, 8, 50]) {
    const pages = await allPages(db, limit);
    assert.deepEqual(pages.flat(), order, `limit ${limit}`);
    assert.ok(pages.slice(0, -1).every((p) => p.length === limit), `full pages at limit ${limit}`);
  }
});

test("more rows sharing one timestamp than fit on a page still page fully", async () => {
  const tie = iso(NOW - 1000);
  const db = makeDb({ api_audit_log: Array.from({ length: 7 }, (_, i) => row(i + 1, tie)) });
  const pages = await allPages(db, 3);
  assert.deepEqual(pages.map((p) => p.length), [3, 3, 1]);
  assert.deepEqual(pages.flat(), [7, 6, 5, 4, 3, 2, 1].map((n) => id(700 + n)));
});

test("the cursor keeps the stored timestamp text exactly and round-trips", () => {
  const { encodeCursor, decodeCursor } = helper(makeDb());
  for (const stored of ["2026-12-09T12:00:00.123456+00:00", "2026-12-09 12:00:00.5+00", "2026-12-09T12:00:00+0000", "2026-12-09T12:00:00.000Z"]) {
    const c = encodeCursor({ created_at: stored, id: id(701) });
    assert.match(c, /^[A-Za-z0-9_-]+$/);
    assert.deepEqual(plain(decodeCursor(c)), { created_at: stored, id: id(701) });
  }
});

test("keysetPage refuses a limit that is not a positive integer and caps it at 100", async () => {
  const db = makeDb({ api_audit_log: Array.from({ length: 105 }, (_, i) => row(i + 1, iso(NOW - i * 1000))) });
  const { keysetPage } = helper(db);
  const base = () => db.client.from("api_audit_log").select("id, created_at").eq("team_id", T.team);
  for (const limit of [0, -1, 1.5, Number.NaN, Infinity]) {
    await assert.rejects(keysetPage(base, { limit }), (e) => e.code === "validation_failed" && e.details.issues[0].path === "limit", String(limit));
  }
  const page = await keysetPage(base, { limit: 500 });
  assert.equal(page.rows.length, 100);
  assert.ok(page.next_cursor);
});

test("a cursor that was not made by encodeCursor is validation_failed on the named field", () => {
  const { encodeCursor, decodeCursor } = helper(makeDb());
  const bad = [
    "", "not a cursor", "2026-12-09T12:00:00Z", Buffer.from("[1,2]").toString("base64url"),
    encodeCursor({ created_at: "yesterday", id: id(701) }), encodeCursor({ created_at: iso(NOW), id: "abc" }), "A".repeat(500),
    // Date.parse accepts these, but they are not timestamps the database returned.
    encodeCursor({ created_at: "1", id: id(701) }), encodeCursor({ created_at: "2026", id: id(701) }),
    encodeCursor({ created_at: "2026-12-09", id: id(701) }), encodeCursor({ created_at: "Dec 9 2026 12:00", id: id(701) }),
    encodeCursor({ created_at: "2026-12-09T12:00:00.1234567Z", id: id(701) }),
  ];
  for (const raw of bad) {
    assert.throws(() => decodeCursor(raw, "before"), (e) => e.code === "validation_failed" && e.details.issues[0].path === "before", raw);
  }
});
