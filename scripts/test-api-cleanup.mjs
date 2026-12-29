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
    api_audit_log: [{ id: id(2430), team_id: T.team, actor_kind: "api_key", action: "post_created", outcome: "ok", created_at: iso(NOW - 91 * DAY) }, { id: id(2431), team_id: T.team, actor_kind: "api_key", action: "post_created", outcome: "ok", created_at: iso(NOW - 10 * DAY) },
      { id: id(2432), team_id: T.team, actor_kind: "web", action: "ai_consent", outcome: "ok", created_at: iso(NOW - 400 * DAY) }],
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
  assert.ok(db.tables.api_audit_log.some((x) => x.id === id(2432)), "the proof that someone agreed to connect an app is kept");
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

/**
 * A client whose `table` builder runs `before(...args)` when `method` is called on it, so a test can
 * change the database between a read and the conditional write that follows it.
 */
function intercept(db, table, method, before) {
  const client = db.client;
  return {
    ...client,
    from(t) {
      const q = client.from(t);
      if (t !== table) return q;
      return new Proxy(q, { get: (target, prop) => (prop !== method ? target[prop] : (...args) => (before(...args), target[method](...args))) });
    },
  };
}
const runWith = async (db, client) =>
  plain(await loadService("src/lib/services/apiCleanup.ts", { ...db, client }, { mocks: { "@/lib/supabaseAdmin": { supabaseAdmin: client } } }).runApiCleanup());

test("an unused API upload is kept when a post appears while it is being deleted", async () => {
  const db = makeDb({ upload_tickets: [ticket(2901)], uploads: [upload(2901)] });
  // A post lands on the upload right after it is marked deleted (between the two post checks).
  const raced = intercept(db, "uploads", "update", (values) => {
    if (values.storage_deleted === true) db.tables.scheduled_posts.push(post(2902, { status: "draft", upload_id: id(2901) }));
  });
  const report = await runWith(db, raced);
  assert.deepEqual(db.storage.removed, []);
  assert.equal(db.tables.uploads[db.tables.uploads.length - 1].storage_deleted, false);
  assert.equal(report.uploads_deleted, 0);
});

test("expired approvals: the delete re-checks status and age, and the audit counts only rows really deleted", async () => {
  const db = makeDb({
    scheduled_posts: [
      post(3301, { group_id: id(3390), pending_since: iso(NOW - 8 * DAY) }), // approved in between
      post(3302, { group_id: id(3390), pending_since: iso(NOW - 8 * DAY) }), // edited in between
      post(3303, { group_id: id(3390), pending_since: iso(NOW - 8 * DAY) }), // really expires
      post(3304, { group_id: id(3391), pending_since: null, created_at: iso(NOW - 8 * DAY) }), // edited in between
    ],
  });
  let raced = false;
  const client = intercept(db, "scheduled_posts", "delete", () => {
    if (raced) return;
    raced = true;
    const row = (n) => db.tables.scheduled_posts.find((x) => x.id === id(n));
    row(3301).status = "scheduled";
    row(3302).pending_since = iso(NOW);
    row(3304).pending_since = iso(NOW);
  });
  const report = await runWith(db, client);
  assert.deepEqual(db.tables.scheduled_posts.map((x) => x.id).sort(), [id(3301), id(3302), id(3304)]);
  const rows = db.tables.api_audit_log.filter((x) => x.action === "group_expired");
  assert.deepEqual(rows.map((x) => [x.target_id, x.detail]), [[id(3390), "1 post not approved within 7 days"]]);
  assert.deepEqual([report.posts_expired, report.groups_expired], [1, 1]);
});

test("stale tickets: a pending ticket whose uploads row exists (claim released after the insert) is completed", async () => {
  const db = makeDb({
    upload_tickets: [ticket(3401, { status: "pending", upload_id: null, completed_at: null, created_at: iso(NOW - 30 * HOUR), claimed_at: iso(NOW - 29 * HOUR) })],
    uploads: [upload(3401, { created_at: iso(NOW - 29 * HOUR) })],
  }, { objects: objects(3401) });
  const report = await run(db);
  const t = db.tables.upload_tickets.find((x) => x.id === id(3401));
  assert.deepEqual([t.status, t.upload_id, t.completed_at], ["completed", id(3401), iso(NOW)]);
  assert.deepEqual(db.storage.removed, []);
  assert.deepEqual([report.tickets_completed, report.tickets_expired], [1, 0]);
});

test("a file another live uploads row points at is never removed, by the sweep or the unused-upload rule", async () => {
  const db = makeDb({
    upload_tickets: [ticket(3501, { status: "failed", upload_id: null, completed_at: null, created_at: iso(NOW - 2 * DAY) }), ticket(3502)],
    uploads: [
      upload(3502),
      upload(3510, { file_path: path_(3501) }), // a website row registered on the failed ticket's object
      upload(3511, { file_path: path_(3502) }), // a second row on the unused upload's object
    ],
    scheduled_posts: [post(3520, { status: "scheduled", upload_id: id(3510) }), post(3521, { status: "scheduled", upload_id: id(3511) })],
  }, { objects: objects(3501, 3502) });
  const report = await run(db);
  assert.deepEqual(db.storage.removed, []);
  assert.equal(db.tables.upload_tickets.find((x) => x.id === id(3501)).completed_at, iso(NOW), "swept without deleting the shared file");
  assert.equal(db.tables.uploads.find((x) => x.id === id(3502)).storage_deleted, false);
  assert.deepEqual(report.errors, []);
});

test("unused API uploads: a conversion or overlay-burn job that is running or recent keeps the file", async () => {
  const job = (n, upId, over) => ({ id: id(n), source_upload_id: id(upId), status: "done", updated_at: iso(NOW - 10 * DAY), ...over });
  const db = makeDb({
    upload_tickets: [3601, 3602, 3603, 3604].map((n) => ticket(n)),
    uploads: [3601, 3602, 3603, 3604].map((n) => upload(n)),
    vertical_conversions: [job(3651, 3601, { status: "processing" }), job(3652, 3604)],
    overlay_burn_jobs: [job(3653, 3602, { status: "failed", updated_at: iso(NOW - 2 * DAY) })],
  });
  const report = await run(db);
  // 3601: conversion still running; 3602: burn finished 2 days ago; 3603: no job; 3604: conversion finished long ago.
  assert.deepEqual(db.storage.removed.sort(), [`clips/${path_(3603)}`, `clips/${path_(3604)}`].sort());
  assert.equal(report.uploads_deleted, 2);
});

test("an error after an upload was marked deleted undoes the mark", async () => {
  const db = makeDb({ upload_tickets: [ticket(3701)], uploads: [upload(3701)] });
  let marked = false;
  const failing = {
    ...db.client,
    from(t) {
      // The second post check (after the mark) fails.
      if (t === "scheduled_posts" && marked) throw new Error("read failed");
      return db.client.from(t);
    },
  };
  const client = intercept({ client: failing }, "uploads", "update", (values) => { if (values.storage_deleted === true) marked = true; });
  const report = await runWith(db, client);
  assert.ok(marked);
  assert.equal(db.tables.uploads.find((x) => x.id === id(3701)).storage_deleted, false);
  assert.deepEqual(db.storage.removed, []);
  assert.ok(report.errors.includes("unused_uploads"));
});

test("only an object-not-found answer counts as removed; a missing bucket is an error", async () => {
  const db = makeDb({
    upload_tickets: [ticket(3801, { status: "expired", upload_id: null, completed_at: null, created_at: iso(NOW - 2 * DAY) }), ticket(3802)],
    uploads: [upload(3802)],
  });
  const storage = { from: () => ({ remove: async () => ({ data: null, error: { message: "Bucket not found", statusCode: "404" } }) }) };
  const report = await runWith(db, { ...db.client, storage });
  assert.equal(db.tables.upload_tickets.find((x) => x.id === id(3801)).completed_at, null, "left for the next run");
  assert.equal(db.tables.uploads.find((x) => x.id === id(3802)).storage_deleted, false);
  assert.deepEqual([...report.errors].sort(), ["sweep_tickets", "unused_uploads"]);

  const gone = makeDb({ upload_tickets: [ticket(3803, { status: "expired", upload_id: null, completed_at: null, created_at: iso(NOW - 2 * DAY) })] });
  const missing = { from: () => ({ remove: async () => ({ data: null, error: { message: "Object not found", statusCode: "404" } }) }) };
  const ok = await runWith(gone, { ...gone.client, storage: missing });
  assert.deepEqual([ok.tickets_swept, ok.errors], [1, []]);
});

test("the post check is one request per batch of uploads, not one per upload", async () => {
  const ns = [3901, 3902, 3903, 3904, 3905];
  const db = makeDb({ upload_tickets: ns.map((n) => ticket(n)), uploads: ns.map((n) => upload(n)) });
  await run(db);
  const postReads = db.calls.filter((q) => q.table === "scheduled_posts" && q.op === "select" && q.args.some(([op, col]) => op === "in" && col === "upload_id"));
  // One batch read before marking, then one re-check per upload after its mark.
  assert.equal(postReads.length, 1 + ns.length);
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
  assert.ok(src.indexOf("runApiCleanup()") > 0 && src.indexOf("runApiCleanup()") < src.indexOf("for (const acct of due)"), "runs before the token refresh loop");
  assert.match(src, /process\.env\.UPLOADS_BUCKET \|\| "uploads"/, "the existing cleanup's bucket fallback is unchanged");
});

const routeMocks = (db, extra = {}) => ({
  "next/server": nextServer, "@/lib/supabaseAdmin": { supabaseAdmin: db.client },
  "@/lib/facebook": {}, "@/lib/instagram": {}, "@/lib/x": {}, "@/lib/linkedin": {}, "@/lib/blueskyUpload": {},
  "@/lib/pinterest": {}, "@/lib/reconnectNotice": { maybeSendReconnectEmail: async () => {} }, "@/lib/nightlyJobAlert": { alertNightlyJob: async () => false }, ...extra,
});
// One account whose token is far from expiry, so the refresh loop makes no network call.
// Plus a website upload whose only post was published 8 days ago, for the existing 7-day storage cleanup.
const routeDb = (accounts = [{ id: id(3101), provider: "facebook", team_id: T.team, expiry: "2099-01-01T00:00:00.000Z" }]) => {
  const db = seed();
  db.tables.platform_accounts = accounts;
  db.tables.uploads.push(upload(3150, { file_path: `${T.team}/website.mp4` }));
  db.tables.scheduled_posts.push(post(3151, { status: "posted", upload_id: id(3150), scheduled_for: iso(NOW - 8 * DAY) }));
  return db;
};
const cleanedBoth = (db, res) => {
  assert.deepEqual([res.body.api_cleanup.posts_expired, res.body.api_cleanup.uploads_deleted, res.body.api_cleanup.errors], [2, 1, []]);
  assert.ok(db.storage.removed.includes(`clips/${path_(2403)}`), "API cleanup ran");
  assert.ok(db.storage.removed.includes(`clips/${T.team}/website.mp4`), "the existing storage cleanup ran");
};
const callNightly = (db, extra) => {
  const route = loadTs("src/app/api/worker/refresh-tokens/route.ts", { mocks: routeMocks(db, extra), env: { ...ENV, WORKER_SECRET: "s", NIGHTLY_FILE_CLEANUP: "on" }, now: NOW });
  return callRoute(route.GET, { url: "https://clipdash.test/api/worker/refresh-tokens", headers: { authorization: "Bearer s" } });
};

test("through the route: the cleanup runs and its report is in the response", async () => {
  const db = routeDb();
  const res = await callNightly(db);
  assert.equal(res.status, 200);
  assert.equal(res.body.ok, true);
  assert.deepEqual([res.body.refreshed, res.body.failed, res.body.results], [0, 0, []]);
  cleanedBoth(db, res);
});

test("through the route: with no platform accounts both cleanups still run, and the answer keeps its fields", async () => {
  const db = routeDb([]);
  const res = await callNightly(db);
  assert.equal(res.status, 200);
  assert.deepEqual([res.body.ok, res.body.message, res.body.refreshed, res.body.results], [true, "No accounts to refresh", 0, []]);
  cleanedBoth(db, res);
});

test("through the route: when the accounts read fails both cleanups still run, and the 500 keeps its fields", async () => {
  const db = routeDb();
  const failed = () => new Proxy({}, { get: (_, p) => (p === "then" ? (resolve) => resolve({ data: null, error: { message: "read failed" } }) : () => failed()) });
  const client = { ...db.client, from: (t) => (t === "platform_accounts" ? failed() : db.client.from(t)) };
  const res = await callNightly({ ...db, client });
  assert.equal(res.status, 500);
  assert.deepEqual([res.body.ok, res.body.error], [false, "read failed"]);
  cleanedBoth(db, res);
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
  const route = loadTs("src/app/api/worker/refresh-tokens/route.ts", { mocks: routeMocks(db), env: { ...ENV, WORKER_SECRET: "s", NIGHTLY_FILE_CLEANUP: "on" }, now: NOW });
  const res = await callRoute(route.GET, { url: "https://clipdash.test/api/worker/refresh-tokens", headers: { authorization: "Bearer wrong" } });
  assert.equal(res.status, 500);
  assert.deepEqual(db.storage.removed, []);
  assert.equal(db.tables.scheduled_posts.length, 6);
});

// ── Time limit (the nightly route has 300 s in all, and the token refresh runs after this) ──

const ALL_STEPS = ["expire_approvals", "stale_tickets", "sweep_tickets", "unused_uploads", "prune_rate", "prune_idempotency", "prune_audit", "prune_sign_in"];

test("past its deadline the cleanup starts no step, changes nothing and reports every step as skipped", async () => {
  const db = seed();
  const before = JSON.stringify(db.tables);
  const report = plain(await loadService("src/lib/services/apiCleanup.ts", db).runApiCleanup({ deadlineMs: 0 }));
  assert.deepEqual(report.skipped, ALL_STEPS);
  assert.deepEqual([report.stopped_early, report.errors], [[], []]);
  assert.equal(JSON.stringify(db.tables), before);
  assert.deepEqual(db.storage.removed, []);
});

test("the deadline stops a step between batches and skips the steps after it; a normal run skips nothing", async () => {
  const expired = Array.from({ length: 150 }, (_, i) => ticket(2700 + i, { status: "expired", upload_id: null, completed_at: null, created_at: iso(NOW - 25 * HOUR) }));
  const make = () => makeDb({ upload_tickets: expired }, { objects: objects(...expired.map((_, i) => 2700 + i)) });
  const db = make();
  // The clock passes the deadline once the first batch of 100 files is removed.
  const now = () => (db.storage.removed.length >= 100 ? NOW + 61_000 : NOW);
  const report = plain(await loadService("src/lib/services/apiCleanup.ts", db).runApiCleanup({ now }));
  assert.equal(db.storage.removed.length, 100);
  assert.equal(report.tickets_swept, 100);
  assert.deepEqual(report.stopped_early, ["sweep_tickets"]);
  assert.deepEqual(report.skipped, ["unused_uploads", "prune_rate", "prune_idempotency", "prune_audit", "prune_sign_in"]);
  assert.deepEqual(report.errors, []);
  // The next night picks up the rest.
  const full = make();
  const all = plain(await loadService("src/lib/services/apiCleanup.ts", full).runApiCleanup());
  assert.deepEqual([full.storage.removed.length, all.skipped, all.stopped_early], [150, [], []]);
});

test("the nightly route has the full 300 s", () => {
  const src = fs.readFileSync(path.join(root, "src/app/api/worker/refresh-tokens/route.ts"), "utf8");
  assert.match(src, /^export const maxDuration = 300;$/m);
});
