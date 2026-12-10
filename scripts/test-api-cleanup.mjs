// Run: node --test scripts/test-api-cleanup.mjs
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { root, loadTs, nextServer, callRoute } from "./harness.mjs";
import { makeDb, loadService, plain, ENV, T, U, A, UP, NOW, HOUR, iso, id } from "./apiFixtures.mjs";

const DAY = 24 * HOUR;
const MIN = 60_000;
const path_ = (n) => `${T.team}/api/${id(n)}.mp4`;
const ticket = (n, over) => ({ id: id(n), team_id: T.team, user_id: U.me, status: "completed", object_path: path_(n), upload_id: id(n), declared_size: 9, created_at: iso(NOW - 9 * DAY), completed_at: iso(NOW - 8 * DAY), ...over });
const upload = (n, over) => ({ id: id(n), team_id: T.team, user_id: U.me, bucket: "clips", file_path: path_(n), file_size: 9, storage_deleted: false, created_at: iso(NOW - 8 * DAY), ...over });
const post = (n, over) => ({ id: id(n), team_id: T.team, user_id: U.me, platform_account_id: A.ig, provider: "instagram", upload_id: UP.ready, status: "pending_approval", scheduled_for: iso(NOW + DAY), created_at: iso(NOW - DAY), ...over });
const bytes = { bytes: new Uint8Array(9), contentType: "video/mp4" };
const objects = (...ns) => Object.fromEntries(ns.map((n) => [`clips/${path_(n)}`, bytes]));
const run = async (db) => plain(await loadService("src/lib/services/apiCleanup.ts", db).runApiCleanup());

function seed() {
  return makeDb({
    upload_tickets: [ticket(2401, { status: "pending", upload_id: null, completed_at: null, created_at: iso(NOW - 25 * HOUR) }),
      ticket(2402, { status: "pending", upload_id: null, completed_at: null, created_at: iso(NOW - 23 * HOUR) }),
      ticket(2403), ticket(2404), ticket(2405, { completed_at: iso(NOW - 6 * DAY) })],
    uploads: [upload(2403), upload(2404), upload(2405)],
    scheduled_posts: [post(2410, { group_id: id(2490), pending_since: iso(NOW - 8 * DAY) }), post(2411, { group_id: id(2490), pending_since: iso(NOW - 8 * DAY) }),
      post(2412, { group_id: id(2491), pending_since: iso(NOW - 6 * DAY) }), post(2413, { group_id: id(2492), status: "scheduled", pending_since: iso(NOW - 9 * DAY) }),
      post(2414, { group_id: id(2493), status: "posted", upload_id: id(2404) })],
    api_rate_counters: [{ actor: "k", bucket: "all", window_start: iso(NOW - 3 * DAY), count: 5 }, { actor: "k", bucket: "all", window_start: iso(NOW - HOUR), count: 5 }],
    api_idempotency: [{ id: id(2420), team_id: T.team, actor_id: "k", key: "a", request_hash: "h", status_code: 201, created_at: iso(NOW - 25 * HOUR) }, { id: id(2421), team_id: T.team, actor_id: "k", key: "b", request_hash: "h", status_code: 201, created_at: iso(NOW - HOUR) }],
    api_audit_log: [{ id: id(2430), team_id: T.team, actor_kind: "api_key", action: "post_created", outcome: "ok", created_at: iso(NOW - 91 * DAY) }, { id: id(2431), team_id: T.team, actor_kind: "api_key", action: "post_created", outcome: "ok", created_at: iso(NOW - 10 * DAY) }],
  }, { objects: objects(2401, 2403, 2404, 2405) });
}

test("nightly API cleanup", async () => {
  const db = seed();
  const report = await run(db);
  assert.deepEqual(db.storage.removed.sort(), [`clips/${path_(2401)}`, `clips/${path_(2403)}`].sort());
  const t = Object.fromEntries(db.tables.upload_tickets.map((x) => [x.id, x.status]));
  assert.deepEqual([t[id(2401)], t[id(2402)]], ["expired", "pending"]);
  const u = Object.fromEntries(db.tables.uploads.map((x) => [x.id, x.storage_deleted]));
  assert.deepEqual([u[id(2403)], u[id(2404)], u[id(2405)], u[UP.ready]], [true, false, false, false]);
  assert.deepEqual(db.tables.scheduled_posts.map((x) => x.id).sort(), [id(2412), id(2413), id(2414)].sort());
  const expired = db.tables.api_audit_log.filter((x) => x.action === "group_expired");
  assert.deepEqual(expired.map((x) => [x.actor_kind, x.target_type, x.target_id, x.team_id, x.outcome, x.detail, x.user_id]),
    [["system", "post_group", id(2490), T.team, "ok", "2 posts not approved within 7 days", U.me]]);
  assert.equal(db.tables.api_rate_counters.length, 1);
  assert.deepEqual(db.tables.api_idempotency.map((x) => x.id), [id(2421)]);
  assert.ok(!db.tables.api_audit_log.some((x) => x.id === id(2430)));
  assert.deepEqual([report.tickets_expired, report.uploads_deleted, report.groups_expired, report.posts_expired, report.errors], [1, 1, 1, 2, []]);
  assert.deepEqual([report.rate_rows_pruned, report.idempotency_rows_pruned, report.audit_rows_pruned, report.tickets_swept], [1, 1, 1, 1]);
});

test("a second run changes nothing and removes no file again", async () => {
  const db = seed();
  await run(db);
  const removed = [...db.storage.removed];
  const before = JSON.stringify(db.tables);
  const report = await run(db);
  assert.deepEqual(db.storage.removed, removed);
  assert.equal(JSON.stringify(db.tables), before);
  assert.deepEqual([report.tickets_expired, report.tickets_swept, report.uploads_deleted, report.posts_expired, report.errors], [0, 0, 0, 0, []]);
});

test("expired approvals: a NULL pending_since counts from created_at; no caption text in the audit row", async () => {
  const db = makeDb({
    scheduled_posts: [
      post(2501, { group_id: null, pending_since: null, created_at: iso(NOW - 8 * DAY), title: "SECRET TITLE", description: "SECRET CAPTION" }),
      post(2502, { group_id: id(2590), pending_since: null, created_at: iso(NOW - 6 * DAY) }),
      post(2503, { group_id: id(2591), pending_since: iso(NOW - 8 * DAY), created_at: iso(NOW - 9 * DAY), user_id: U.mate }),
    ],
  });
  const report = await run(db);
  assert.deepEqual(db.tables.scheduled_posts.map((x) => x.id), [id(2502)]);
  const rows = db.tables.api_audit_log.filter((x) => x.action === "group_expired");
  assert.deepEqual(rows.map((x) => [x.target_id, x.user_id, x.detail]).sort(),
    [[id(2501), U.me, "1 post not approved within 7 days"], [id(2591), U.mate, "1 post not approved within 7 days"]].sort());
  assert.ok(!JSON.stringify(db.tables.api_audit_log).includes("SECRET"));
  assert.deepEqual([report.groups_expired, report.posts_expired], [2, 2]);
});

test("stale tickets: an uploaded ticket whose uploads row exists is completed and keeps its file", async () => {
  const db = makeDb({
    upload_tickets: [
      // Crash after the uploads row was written: finish the ticket, never delete the file.
      ticket(2601, { status: "uploaded", upload_id: null, completed_at: null, created_at: iso(NOW - 30 * HOUR), claimed_at: iso(NOW - 29 * HOUR) }),
      // Uploaded but never checked (no uploads row), claim long dead: expire and delete.
      ticket(2602, { status: "uploaded", upload_id: null, completed_at: null, created_at: iso(NOW - 30 * HOUR), claimed_at: iso(NOW - 29 * HOUR) }),
      // A claim taken a moment ago may still be running: leave it alone.
      ticket(2603, { status: "uploaded", upload_id: null, completed_at: null, created_at: iso(NOW - 25 * HOUR), claimed_at: iso(NOW - MIN) }),
    ],
    uploads: [upload(2601, { created_at: iso(NOW - 29 * HOUR) })],
  }, { objects: objects(2601, 2602, 2603) });
  const report = await run(db);
  const t = Object.fromEntries(db.tables.upload_tickets.map((x) => [x.id, x]));
  assert.deepEqual([t[id(2601)].status, t[id(2601)].upload_id, t[id(2601)].completed_at], ["completed", id(2601), iso(NOW)]);
  assert.deepEqual([t[id(2602)].status, t[id(2603)].status], ["expired", "uploaded"]);
  assert.deepEqual(db.storage.removed, [`clips/${path_(2602)}`]);
  assert.equal(db.tables.uploads.find((x) => x.id === id(2601)).storage_deleted, false);
  assert.deepEqual([report.tickets_completed, report.tickets_expired, report.tickets_swept], [1, 1, 1]);
});

test("sweep: expired and failed tickets lose their file once, after their upload window; a ticket with an uploads row keeps it", async () => {
  const db = makeDb({
    upload_tickets: [
      ticket(2701, { status: "expired", upload_id: null, completed_at: null, created_at: iso(NOW - 2 * DAY) }),
      ticket(2702, { status: "failed", upload_id: null, completed_at: null, created_at: iso(NOW - 2 * DAY), failure_reason: "it is empty" }),
      // Expired by a key revoke an hour ago: its signed URL may still be used, so wait until the next night.
      ticket(2703, { status: "expired", upload_id: null, completed_at: null, created_at: iso(NOW - HOUR) }),
      ticket(2704, { status: "expired", upload_id: null, completed_at: null, created_at: iso(NOW - 2 * DAY) }),
    ],
    uploads: [upload(2704, { created_at: iso(NOW - 2 * DAY) })],
    scheduled_posts: [post(2705, { status: "scheduled", upload_id: id(2704) })],
  }, { objects: objects(2701, 2703, 2704) });
  const report = await run(db);
  assert.deepEqual(db.storage.removed.sort(), [`clips/${path_(2701)}`, `clips/${path_(2702)}`].sort());
  const t = Object.fromEntries(db.tables.upload_tickets.map((x) => [x.id, x]));
  assert.deepEqual([t[id(2701)].status, t[id(2702)].status, t[id(2702)].failure_reason], ["expired", "failed", "it is empty"]);
  assert.deepEqual([t[id(2701)].completed_at, t[id(2702)].completed_at, t[id(2703)].completed_at, t[id(2704)].completed_at], [iso(NOW), iso(NOW), null, iso(NOW)]);
  assert.equal(report.tickets_swept, 3);
  await run(db);
  assert.equal(db.storage.removed.length, 2, "swept tickets are not attempted again");
});

test("unused API uploads: any post keeps the file; website uploads and deleted files are skipped; the upload's own bucket is used", async () => {
  const statuses = ["draft", "pending_approval", "scheduled", "posting", "ig_processing", "failed", "posted"];
  const db = makeDb({
    upload_tickets: [ticket(2801), ...statuses.map((_, i) => ticket(2810 + i)), ticket(2820), ticket(2821, { upload_id: id(2899) })],
    uploads: [upload(2801, { bucket: "other" }), ...statuses.map((_, i) => upload(2810 + i)), upload(2820, { storage_deleted: true }),
      upload(2830, { file_path: `${T.team}/website.mp4` }), upload(2899)],
    scheduled_posts: statuses.map((status, i) => post(2850 + i, { status, upload_id: id(2810 + i), pending_since: iso(NOW - HOUR) })),
  });
  const report = await run(db);
  assert.deepEqual(db.storage.removed, [`other/${path_(2801)}`]);
  const deleted = db.tables.uploads.filter((x) => x.storage_deleted).map((x) => x.id).sort();
  assert.deepEqual(deleted, [UP.deleted, id(2801), id(2820)].sort());
  assert.equal(report.uploads_deleted, 1);
});

test("an unused API upload is kept when a post appears while it is being deleted", async () => {
  const db = makeDb({ upload_tickets: [ticket(2901)], uploads: [upload(2901)] });
  // A post lands on the upload right after it is marked deleted (between the two post checks).
  const client = db.client;
  const raced = {
    ...client,
    from(table) {
      const q = client.from(table);
      if (table !== "uploads") return q;
      return new Proxy(q, {
        get(target, prop) {
          if (prop !== "update") return target[prop];
          return (values) => {
            if (values.storage_deleted === true) db.tables.scheduled_posts.push(post(2902, { status: "draft", upload_id: id(2901) }));
            return target.update(values);
          };
        },
      });
    },
  };
  const report = plain(await loadService("src/lib/services/apiCleanup.ts", { ...db, client: raced }, { mocks: { "@/lib/supabaseAdmin": { supabaseAdmin: raced } } }).runApiCleanup());
  assert.deepEqual(db.storage.removed, []);
  assert.equal(db.tables.uploads[db.tables.uploads.length - 1].storage_deleted, false);
  assert.equal(report.uploads_deleted, 0);
});

test("idempotency rows: older than 24 h, and unfinished ones abandoned for 10 minutes, are pruned", async () => {
  const row = (n, over) => ({ id: id(n), team_id: T.team, actor_id: "k", key: `k${n}`, request_hash: "h", status_code: 201, created_at: iso(NOW - HOUR), ...over });
  const db = makeDb({
    api_idempotency: [row(3001, { created_at: iso(NOW - 25 * HOUR) }), row(3002, { status_code: null, created_at: iso(NOW - 20 * MIN) }),
      row(3003, { status_code: null, created_at: iso(NOW - 5 * MIN) }), row(3004)],
  });
  const report = await run(db);
  assert.deepEqual(db.tables.api_idempotency.map((x) => x.id), [id(3003), id(3004)]);
  assert.equal(report.idempotency_rows_pruned, 2);
});

test("every candidate read is limited to 500 rows and compares times in the database", async () => {
  const db = seed();
  await run(db);
  const reads = db.calls.filter((q) => q.op === "select" && ["upload_tickets", "scheduled_posts"].includes(q.table) && q.args.some(([op]) => op === "lt"));
  assert.ok(reads.length >= 5);
  for (const q of reads) {
    const limit = q.args.find(([op]) => op === "limit")?.[1];
    assert.ok(limit >= 1 && limit <= 500, `${q.table} limit ${limit}`);
    for (const [op, , v] of q.args.filter(([op]) => op === "lt")) assert.match(v, /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/, op);
  }
});

test("one failing step is reported and the others still run", async () => {
  const db = seed();
  const client = { ...db.client, from: (table) => { if (table === "upload_tickets") throw new Error("boom: secret detail"); return db.client.from(table); } };
  const report = plain(await loadService("src/lib/services/apiCleanup.ts", db, { mocks: { "@/lib/supabaseAdmin": { supabaseAdmin: client } } }).runApiCleanup());
  assert.deepEqual(report.errors, ["stale_tickets", "sweep_tickets", "unused_uploads"]);
  assert.equal(report.posts_expired, 2);
  assert.equal(report.audit_rows_pruned, 1);
  assert.ok(!JSON.stringify(report).includes("secret"));
});

// ── The nightly route ───────────────────────────────────────────────────────

test("the nightly route runs it and reports it", () => {
  const src = fs.readFileSync(path.join(root, "src/app/api/worker/refresh-tokens/route.ts"), "utf8");
  assert.match(src, /import \{ runApiCleanup \} from "@\/lib\/services\/apiCleanup";/);
  assert.match(src, /api_cleanup/);
  assert.ok(src.indexOf("runApiCleanup()") > src.indexOf("ai_clip_audio_chunks"), "runs after the existing cleanups");
  assert.match(src, /process\.env\.UPLOADS_BUCKET \|\| "uploads"/, "the existing cleanup's bucket fallback is unchanged");
});

const routeMocks = (db, extra = {}) => ({
  "next/server": nextServer, "@/lib/supabaseAdmin": { supabaseAdmin: db.client },
  "@/lib/facebook": {}, "@/lib/instagram": {}, "@/lib/x": {}, "@/lib/linkedin": {}, "@/lib/blueskyUpload": {},
  "@/lib/pinterest": {}, "@/lib/email": { sendReconnectEmail: async () => {} }, ...extra,
});
// One account whose token is far from expiry, so the refresh loop makes no network call.
const routeDb = () => {
  const db = seed();
  db.tables.platform_accounts = [{ id: id(3101), provider: "facebook", team_id: T.team, expiry: "2099-01-01T00:00:00.000Z" }];
  return db;
};
const callNightly = (db, extra) => {
  const route = loadTs("src/app/api/worker/refresh-tokens/route.ts", { mocks: routeMocks(db, extra), env: { ...ENV, WORKER_SECRET: "s" }, now: NOW });
  return callRoute(route.GET, { url: "https://clipdash.test/api/worker/refresh-tokens", headers: { authorization: "Bearer s" } });
};

test("through the route: the cleanup runs and its report is in the response", async () => {
  const db = routeDb();
  const res = await callNightly(db);
  assert.equal(res.status, 200);
  assert.equal(res.body.ok, true);
  assert.deepEqual([res.body.refreshed, res.body.failed], [0, 0]);
  assert.deepEqual([res.body.api_cleanup.posts_expired, res.body.api_cleanup.uploads_deleted, res.body.api_cleanup.errors], [2, 1, []]);
  assert.ok(db.storage.removed.includes(`clips/${path_(2403)}`));
});

test("through the route: a cleanup that throws never changes the token refresh answer", async () => {
  const db = routeDb();
  const res = await callNightly(db, { "@/lib/services/apiCleanup": { runApiCleanup: async () => { throw new Error("down"); } } });
  assert.equal(res.status, 200);
  assert.equal(res.body.ok, true);
  assert.deepEqual(res.body.api_cleanup, { errors: ["api_cleanup"] });
});

test("through the route: refused without the worker secret, and nothing is cleaned", async () => {
  const db = routeDb();
  const route = loadTs("src/app/api/worker/refresh-tokens/route.ts", { mocks: routeMocks(db), env: { ...ENV, WORKER_SECRET: "s" }, now: NOW });
  const res = await callRoute(route.GET, { url: "https://clipdash.test/api/worker/refresh-tokens", headers: { authorization: "Bearer wrong" } });
  assert.equal(res.status, 500);
  assert.deepEqual(db.storage.removed, []);
  assert.equal(db.tables.scheduled_posts.length, 5);
});
