// Run: node --test scripts/test-upload-tickets.mjs
import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { callRoute } from "./harness.mjs";
import { makeDb, loadService, testActor, plain, T, U, UP, NOW, HOUR, iso, id, KEY } from "./apiFixtures.mjs";

const svc = (db) => loadService("src/lib/services/uploadTickets.ts", db);
const input = (over) => ({ filename: "My clip.mp4", size_bytes: 5_000_000, content_type: "video/mp4", ...over });

test("a ticket gives a signed PUT, curl, TUS details, a drop link and a 2-hour expiry", async () => {
  const db = makeDb();
  const out = plain(await svc(db).createUploadTicket(testActor(), input()));
  const row = db.tables.upload_tickets[0];
  assert.equal(out.id, row.id);
  assert.equal(row.object_path, `${T.team}/api/${row.id}.mp4`);
  assert.equal(out.put.method, "PUT");
  assert.equal(out.put.url, `https://supabase.test/storage/v1/object/upload/sign/clips/${row.object_path}?token=tok-1`);
  assert.deepEqual(out.put.headers, { "Content-Type": "video/mp4" });
  assert.match(out.curl, /^curl -T "My clip\.mp4" -H "Content-Type: video\/mp4" "https:\/\/supabase\.test\//);
  assert.equal(out.resumable.endpoint, "https://supabase.test/storage/v1/upload/resumable/sign");
  assert.equal(out.resumable.headers["x-signature"], "tok-1");
  assert.deepEqual(out.resumable.metadata, { bucketName: "clips", objectName: row.object_path, contentType: "video/mp4" });
  const token = out.browser_upload_url.split("#")[1];
  assert.match(out.browser_upload_url, /^https:\/\/clipdash\.test\/drop#[A-Za-z0-9_-]{43}$/);
  assert.equal(row.human_token_hash, crypto.createHash("sha256").update(token).digest("hex"));
  assert.ok(!JSON.stringify(db.tables).includes(token), "the drop token is never stored");
  assert.deepEqual([out.status, out.expires_at, row.expires_at, row.declared_size, row.actor], ["pending", iso(NOW + 2 * HOUR), iso(NOW + 2 * HOUR), 5_000_000, `key:${KEY.mine}`]);
  assert.equal(out.complete_url, `https://clipdash.test/api/v1/uploads/${row.id}/complete`);
});

test("read keys can't create uploads", async () => {
  await assert.rejects(svc(makeDb()).createUploadTicket(testActor({ mode: "read" }), input()), (e) => e.code === "forbidden_mode");
});

test("only mp4, mov, m4v, webm (any case) with a video content type", async () => {
  const s = svc(makeDb());
  for (const bad of [input({ filename: "a.mkv" }), input({ filename: "a.mp4", content_type: "text/plain" }), input({ filename: "noext" })]) {
    await assert.rejects(s.createUploadTicket(testActor(), bad), (e) => e.code === "unsupported_file_type" && e.status === 415);
  }
  await s.createUploadTicket(testActor(), input({ filename: "A.MOV", content_type: "video/quicktime" }));
});

test("1 GB is the most a ticket accepts", async () => {
  const s = svc(makeDb());
  await s.createUploadTicket(testActor(), input({ size_bytes: 1_073_741_824 }));
  await assert.rejects(s.createUploadTicket(testActor(), input({ size_bytes: 1_073_741_825 })), (e) => e.code === "upload_too_large" && e.status === 413);
});

test("the storage cap counts stored files and open tickets' declared sizes", async () => {
  const GB = 1024 ** 3;
  const db = makeDb({ upload_tickets: [{ id: id(700), team_id: T.team, user_id: U.me, status: "pending", declared_size: 1 * GB, created_at: iso(NOW - HOUR) }] });
  db.tables.uploads.find((u) => u.id === UP.ready).file_size = 24 * GB - 1;
  await assert.rejects(svc(db).createUploadTicket(testActor(), input({ size_bytes: 2 })), (e) => e.code === "storage_limit_reached" && e.status === 403);
});

test("30 tickets per hour per key", async () => {
  const db = makeDb();
  await db.client.rpc("api_rate_hit", { p_actor: `key:${KEY.mine}`, p_bucket: "upload_tickets", p_window_seconds: 3600, p_max: 30, p_cost: 30 });
  await assert.rejects(svc(db).createUploadTicket(testActor(), input()), (e) => e.code === "rate_limited" && /30 upload tickets per hour/.test(e.message));
});

test("get: a ticket, a website upload, and nothing from another team", async () => {
  const db = makeDb({ upload_tickets: [{ id: id(701), team_id: T.team, user_id: U.me, status: "pending", filename: "a.mp4", content_type: "video/mp4", declared_size: 9, expires_at: iso(NOW + HOUR), created_at: iso(NOW - HOUR) },
    { id: id(702), team_id: T.otherTeam, user_id: U.outsider, status: "pending", filename: "b.mp4", declared_size: 9, expires_at: iso(NOW + HOUR), created_at: iso(NOW) }] });
  const s = svc(db);
  assert.deepEqual(pick(plain(await s.getUpload(testActor(), id(701))), ["status", "usable", "filename"]), { status: "pending", usable: false, filename: "a.mp4" });
  assert.deepEqual(pick(plain(await s.getUpload(testActor(), UP.ready)), ["status", "usable", "duration_seconds"]), { status: "completed", usable: true, duration_seconds: 12.5 });
  for (const foreign of [id(702), UP.foreign, id(799)]) await assert.rejects(s.getUpload(testActor(), foreign), (e) => e.code === "upload_not_found");
});

test("list: usable uploads of this team, newest first, paginated", async () => {
  const db = makeDb({ uploads: [{ id: id(45), team_id: T.team, user_id: U.mate, bucket: "clips", file_path: `${T.team}/later.mp4`, file_size: 5, storage_deleted: false, created_at: iso(NOW) }] });
  const page1 = plain(await svc(db).listUploads(testActor(), { limit: 1 }));
  assert.deepEqual([page1.uploads.map((u) => u.id), page1.uploads[0].filename], [[id(45)], "later.mp4"]);
  const page2 = plain(await svc(db).listUploads(testActor(), { limit: 1, cursor: page1.next_cursor }));
  assert.deepEqual([page2.uploads.map((u) => u.id), page2.next_cursor], [[UP.ready], null]);
});

test("POST /api/v1/uploads answers 201", async () => {
  const db = makeDb();
  const route = loadService("src/app/api/v1/uploads/route.ts", db, { mocks: { "@/lib/auth/actor": { ...loadService("src/lib/auth/actor.ts", db), resolveActor: async () => testActor() } } });
  const res = await callRoute(route.POST, { method: "POST", body: input() });
  assert.equal(res.status, 201);
  assert.equal(res.body.data.status, "pending");
});

const routeWithActor = (rel, db) =>
  loadService(rel, db, { mocks: { "@/lib/auth/actor": { ...loadService("src/lib/auth/actor.ts", db), resolveActor: async () => testActor() } } });

test("file names with control or formatting characters (NUL, bidi overrides) are refused", async () => {
  const route = routeWithActor("src/app/api/v1/uploads/route.ts", makeDb());
  for (const filename of ["clip\u0000.mp4", "clip‮gnp.mp4"]) {
    const res = await callRoute(route.POST, { method: "POST", body: input({ filename }) });
    assert.deepEqual([res.status, res.body.error.code, res.body.error.details.issues[0].path], [400, "validation_failed", "filename"]);
  }
});

test("emoji sequences joined by ZWJ/ZWNJ are fine in file names; other control and format characters are not", async () => {
  const route = routeWithActor("src/app/api/v1/uploads/route.ts", makeDb());
  for (const filename of ["\u{1F468}‍\u{1F469}‍\u{1F467}.mp4", "a‌b.mp4"]) {
    const res = await callRoute(route.POST, { method: "POST", body: input({ filename }) });
    assert.equal(res.status, 201, filename);
  }
  for (const filename of ["clip\u0007.mp4", "clip‭x.mp4", "clip⁦x.mp4"]) {
    const res = await callRoute(route.POST, { method: "POST", body: input({ filename }) });
    assert.deepEqual([res.status, res.body.error.code], [400, "validation_failed"], JSON.stringify(filename));
  }
});

test("an empty query parameter (?limit=) counts as absent", async () => {
  const route = routeWithActor("src/app/api/v1/uploads/route.ts", makeDb());
  const res = await callRoute(route.GET, { url: "https://clipdash.test/api/v1/uploads?limit=&cursor=" });
  assert.equal(res.status, 200);
  assert.deepEqual(res.body.data.uploads.map((u) => u.id), [UP.ready]);
});

test("storage reserves open tickets only while they can still get a file: pending for 4 hours, uploaded until finished", async () => {
  const GB = 1024 ** 3;
  const t = (n, status, ageHours, gb) => ({ id: id(n), team_id: T.team, user_id: U.me, status, declared_size: gb * GB, created_at: iso(NOW - ageHours * HOUR) });
  const db = makeDb({ upload_tickets: [t(720, "pending", 1, 1), t(721, "pending", 5, 2), t(722, "uploaded", 5, 4), t(723, "completed", 1, 8), t(724, "expired", 1, 16)] });
  const usage = plain(await loadService("src/lib/services/limits.ts", db).storageUsage(T.team, "creator"));
  assert.equal(usage.reserved_bytes, 5 * GB);
});

test("storage used counts every live upload, past the 1000 rows one read returns", async () => {
  const live = Array.from({ length: 2500 }, (_, i) => ({ id: id(30000 + i), team_id: T.team, user_id: U.me, bucket: "clips", file_path: `f${i}`, file_size: 1000, storage_deleted: false }));
  const liveIds = new Set(live.map((u) => u.id));
  const db = makeDb({ uploads: [...live, { id: id(39999), team_id: T.team, file_size: 5, storage_deleted: true }] }, { maxRows: 1000 });
  const usage = plain(await loadService("src/lib/services/limits.ts", db).storageUsage(T.team, "creator"));
  // The seeded workspace's own three uploads (two live, one deleted) count too.
  const seeded = db.tables.uploads.filter((u) => u.team_id === T.team && !u.storage_deleted && !liveIds.has(u.id) && u.file_size != null).reduce((n, u) => n + u.file_size, 0);
  assert.equal(usage.used_bytes, 2500 * 1000 + seeded);
});

function pick(o, keys) { return Object.fromEntries(keys.map((k) => [k, o[k]])); }
