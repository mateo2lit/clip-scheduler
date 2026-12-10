// Run: node --test scripts/test-upload-tickets.mjs
import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { createRequire } from "node:module";
import { callRoute } from "./harness.mjs";
import { makeDb, loadService, testActor, plain, T, U, UP, NOW, HOUR, iso, id, KEY } from "./apiFixtures.mjs";

// uploadTickets.ts imports the MP4 probe, which imports mp4box (Task 13).
const mp4box = createRequire(import.meta.url)("mp4box");
const svc = (db) => loadService("src/lib/services/uploadTickets.ts", db, { mocks: { mp4box } });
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
  assert.match(out.curl, /^curl -X PUT -H "Content-Type: video\/mp4" --data-binary @"My clip\.mp4" "https:\/\/supabase\.test\//);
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
  const route = loadService("src/app/api/v1/uploads/route.ts", db, { mocks: { mp4box, "@/lib/auth/actor": { ...loadService("src/lib/auth/actor.ts", db), resolveActor: async () => testActor() } } });
  const res = await callRoute(route.POST, { method: "POST", body: input() });
  assert.equal(res.status, 201);
  assert.equal(res.body.data.status, "pending");
});

function pick(o, keys) { return Object.fromEntries(keys.map((k) => [k, o[k]])); }
