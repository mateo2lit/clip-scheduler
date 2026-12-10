// Run: node --test scripts/test-upload-complete.mjs
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { createRequire } from "node:module";
import { callRoute, root } from "./harness.mjs";
import { makeDb, loadService, testActor, plain, T, U, NOW, HOUR, iso, id, KEY, ENV } from "./apiFixtures.mjs";

const require = createRequire(import.meta.url);
const demo = new Uint8Array(fs.readFileSync(path.join(root, "public/clipdash-demo.mp4")));
const TID = id(800);
const TOKEN = "T".repeat(43);
const objectPath = `${T.team}/api/${TID}.mp4`;
const ticket = (over = {}) => ({ id: TID, team_id: T.team, user_id: U.me, actor: `key:${KEY.mine}`, object_path: objectPath, filename: "clip.mp4",
  declared_size: demo.length, content_type: "video/mp4", status: "pending", failure_reason: null, upload_id: null,
  human_token_hash: crypto.createHash("sha256").update(TOKEN).digest("hex"), expires_at: iso(NOW + HOUR), claimed_at: null, completed_at: null,
  created_at: iso(NOW - HOUR), ...over });
const db = (t = {}, bytes = demo) => makeDb({ upload_tickets: [ticket(t)] }, bytes ? { objects: { [`clips/${objectPath}`]: { bytes, contentType: "video/mp4" } } } : {});
const svc = (d) => loadService("src/lib/services/uploadTickets.ts", d, { mocks: { mp4box: require("mp4box") } });

test("complete verifies the file and creates the upload with the ticket's id", async () => {
  const d = db();
  const out = plain(await svc(d).completeUpload(testActor(), TID));
  assert.deepEqual([out.id, out.status, out.usable, out.size_bytes, out.duration_seconds, out.width, out.height], [TID, "completed", true, 65600, 8, 1080, 1920]);
  const up = d.tables.uploads.find((u) => u.id === TID);
  assert.deepEqual([up.team_id, up.user_id, up.bucket, up.file_path, up.file_size, up.storage_deleted], [T.team, U.me, "clips", objectPath, 65600, false]);
  assert.deepEqual([d.tables.upload_tickets[0].status, d.tables.upload_tickets[0].upload_id], ["completed", TID]);
  assert.equal(d.tables.api_audit_log.at(-1).action, "upload_completed");
});

test("complete is idempotent and two at once make one upload", async () => {
  const d = db();
  const s = svc(d);
  await Promise.allSettled([s.completeUpload(testActor(), TID), s.completeUpload(testActor(), TID)]);
  assert.equal((await s.completeUpload(testActor(), TID)).status, "completed");
  assert.equal(d.tables.uploads.filter((u) => u.id === TID).length, 1);
});

test("no file yet: upload_missing_file, and the ticket is free to complete later", async () => {
  const d = db({}, null);
  await assert.rejects(svc(d).completeUpload(testActor(), TID), (e) => e.code === "upload_missing_file");
  assert.equal(d.tables.upload_tickets[0].status, "pending");
});

test("a text file renamed .mp4 is deleted and the ticket fails for good", async () => {
  const d = db({}, new TextEncoder().encode("this is not a video at all, just text"));
  await assert.rejects(svc(d).completeUpload(testActor(), TID), (e) => e.code === "upload_rejected" && e.status === 422 && /not an MP4, MOV, M4V or WebM video/.test(e.message));
  assert.deepEqual(d.storage.removed, [`clips/${objectPath}`]);
  assert.equal(d.tables.upload_tickets[0].status, "failed");
  assert.equal(d.tables.uploads.some((u) => u.id === TID), false);
  await assert.rejects(svc(d).completeUpload(testActor(), TID), (e) => e.code === "upload_rejected");
});

test("bigger than declared + 5% is rejected; within 5% is fine", async () => {
  await assert.rejects(svc(db({ declared_size: 62_000 })).completeUpload(testActor(), TID), (e) => e.code === "upload_rejected" && /65600 bytes, more than the 62000 bytes declared/.test(e.message));
  await svc(db({ declared_size: 63_000 })).completeUpload(testActor(), TID);
});

test("a WebM file behind a .mp4 name is rejected", async () => {
  const webm = new Uint8Array([0x1a, 0x45, 0xdf, 0xa3, ...new Array(60).fill(0)]);
  await assert.rejects(svc(db({ declared_size: 64 }, webm)).completeUpload(testActor(), TID), (e) => e.code === "upload_rejected" && /\.mp4/.test(e.message));
});

test("expired after 24 hours; claimed by another run: try again shortly", async () => {
  await assert.rejects(svc(db({ created_at: iso(NOW - 25 * HOUR) })).completeUpload(testActor(), TID), (e) => e.code === "ticket_expired");
  await assert.rejects(svc(db({ status: "uploaded", claimed_at: iso(NOW - 60_000) })).completeUpload(testActor(), TID), (e) => e.code === "upload_completing");
});

test("a crash after the upload row was written is recovered on the next call", async () => {
  const d = db({ status: "uploaded", claimed_at: iso(NOW - 10 * 60_000) });
  d.tables.uploads.push({ id: TID, team_id: T.team, user_id: U.me, bucket: "clips", file_path: objectPath, file_size: 65600, storage_deleted: false, created_at: iso(NOW) });
  assert.equal((await svc(d).completeUpload(testActor(), TID)).status, "completed");
});

test("a storage server that ignores Range is never read in full; the ticket stays open", async () => {
  const d = db();
  d.fetch = async () => new Response(demo, { status: 200 });
  await assert.rejects(svc(d).completeUpload(testActor(), TID), (e) => e.code === undefined && /range read refused \(200\)/.test(e.message));
  assert.equal(d.tables.upload_tickets[0].status, "pending");
  assert.equal(d.tables.uploads.some((u) => u.id === TID), false);
});

test("other teams' tickets don't exist for this key", async () => {
  const d = db({ team_id: T.otherTeam });
  await assert.rejects(svc(d).completeUpload(testActor(), TID), (e) => e.code === "upload_not_found");
});

test("drop session: a fresh signed URL for a valid link; the right refusal otherwise", async () => {
  const meta = { ip: "198.51.100.9", userAgent: "browser", requestId: "r" };
  const fresh = plain(await svc(db({}, null)).openDropSession(TOKEN, meta));
  assert.deepEqual([fresh.ticket_id, fresh.team_name, fresh.filename, fresh.max_bytes, fresh.status], [TID, "Studio", "clip.mp4", Math.floor(demo.length * 1.05), "pending"]);
  assert.match(fresh.upload.url, /object\/upload\/sign\/clips\//);
  assert.equal(plain(await svc(db()).openDropSession(TOKEN, meta)).upload, null, "file already there: nothing to sign");
  await assert.rejects(svc(db()).openDropSession("x".repeat(43), meta), (e) => e.code === "drop_link_invalid");
  await assert.rejects(svc(db({ status: "completed" })).openDropSession(TOKEN, meta), (e) => e.code === "drop_link_used");
  await assert.rejects(svc(db({ expires_at: iso(NOW - 1) }, null)).openDropSession(TOKEN, meta), (e) => e.code === "drop_link_expired");
});

test("drop links stop working when the ticket's team is not on the API access list", async () => {
  const meta = { ip: "198.51.100.9", userAgent: "browser", requestId: "r", channel: "rest" };
  const d = db();
  const s = loadService("src/lib/services/uploadTickets.ts", d, { env: { ...ENV, API_ACCESS_TEAM_IDS: T.otherTeam }, mocks: { mp4box: require("mp4box") } });
  await assert.rejects(s.openDropSession(TOKEN, meta), (e) => e.code === "api_access_disabled");
  await assert.rejects(s.completeDropUpload(TOKEN, meta), (e) => e.code === "api_access_disabled");
  assert.equal(d.tables.upload_tickets[0].status, "pending");
});

test("drop endpoints are rate-limited per IP (even for unknown links) and per ticket", async () => {
  const meta = { ip: "198.51.100.9", userAgent: "browser", requestId: "r", channel: "rest" };
  const d = db({}, null);
  await d.client.rpc("api_rate_hit", { p_actor: "ip:198.51.100.9", p_bucket: "drop_ip", p_window_seconds: 3600, p_max: 120, p_cost: 120 });
  await assert.rejects(svc(d).openDropSession("x".repeat(43), meta), (e) => e.code === "rate_limited");
  await d.client.rpc("api_rate_hit", { p_actor: `drop:${TID}`, p_bucket: "drop_ticket", p_window_seconds: 3600, p_max: 30, p_cost: 30 });
  await assert.rejects(svc(d).openDropSession(TOKEN, { ...meta, ip: null }), (e) => e.code === "rate_limited");
});

test("drop routes read Authorization: Drop <token>", async () => {
  const d = db();
  const mocks = { mp4box: require("mp4box") };
  const complete = loadService("src/app/api/drop/complete/route.ts", d, { mocks });
  const res = await callRoute(complete.POST, { method: "POST", headers: { authorization: `Drop ${TOKEN}` } });
  assert.deepEqual([res.status, res.body.data.status], [200, "completed"]);
  const session = loadService("src/app/api/drop/session/route.ts", d, { mocks });
  const none = await callRoute(session.POST, { method: "POST" });
  assert.deepEqual([none.status, none.body.error.code], [401, "drop_link_invalid"]);
});
