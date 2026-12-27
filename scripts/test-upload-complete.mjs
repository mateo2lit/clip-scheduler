// Run: node --test scripts/test-upload-complete.mjs
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { callRoute, root } from "./harness.mjs";
import { makeDb, loadService, testActor, plain, T, U, UP, NOW, HOUR, iso, id, KEY, ENV } from "./apiFixtures.mjs";

const demo = new Uint8Array(fs.readFileSync(path.join(root, "public/clipdash-demo.mp4")));
const TID = id(800);
const TOKEN = "T".repeat(43);
const objectPath = `${T.team}/api/${TID}.mp4`;
const ticket = (over = {}) => ({ id: TID, team_id: T.team, user_id: U.me, actor: `key:${KEY.mine}`, object_path: objectPath, filename: "clip.mp4",
  declared_size: demo.length, content_type: "video/mp4", status: "pending", failure_reason: null, upload_id: null,
  human_token_hash: crypto.createHash("sha256").update(TOKEN).digest("hex"), expires_at: iso(NOW + HOUR), claimed_at: null, completed_at: null,
  created_at: iso(NOW - HOUR), ...over });
// The key that created the ticket: drop links work only while it still could.
const apiKey = (over = {}) => ({ id: KEY.mine, team_id: T.team, user_id: U.me, name: "Test key", key_prefix: "cd_live_abcd", key_hash: "h-mine",
  mode: "prepare", allowed_account_ids: null, expires_at: null, last_used_at: null, revoked_at: null, created_at: iso(NOW - 100 * HOUR), ...over });
const db = (t = {}, bytes = demo, key = {}) => makeDb({ upload_tickets: [ticket(t)], api_keys: [apiKey(key)] }, bytes ? { objects: { [`clips/${objectPath}`]: { bytes, contentType: "video/mp4" } } } : {});
const svc = (d) => loadService("src/lib/services/uploadTickets.ts", d);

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
  await assert.rejects(svc(db({ expires_at: iso(NOW - 1) }, null)).openDropSession(TOKEN, meta), (e) => e.code === "drop_link_expired" && e.details.hours === 2 && /2 hours/.test(e.message));
});

test("drop links stop working when the ticket's team is not on the API access list", async () => {
  const meta = { ip: "198.51.100.9", userAgent: "browser", requestId: "r", channel: "rest" };
  const d = db();
  const s = loadService("src/lib/services/uploadTickets.ts", d, { env: { ...ENV, API_ACCESS_TEAM_IDS: T.otherTeam } });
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

// ---- Fix round 1 ----

const GB = 1024 ** 3;
const dropRoutes = (d) => ({
  session: loadService("src/app/api/drop/session/route.ts", d).POST,
  complete: loadService("src/app/api/drop/complete/route.ts", d).POST,
});
const dropCall = (handler) => callRoute(handler, { method: "POST", headers: { authorization: `Drop ${TOKEN}` } });

test("a drop link dies with its key: revoked, expired, user removed, access paused, or an OAuth ticket", async () => {
  const cases = {
    revoked: { key: { revoked_at: iso(NOW - HOUR) } },
    expired: { key: { expires_at: iso(NOW - 1) } },
    removed: { tweak: (d) => { d.tables.team_members = d.tables.team_members.filter((m) => !(m.team_id === T.team && m.user_id === U.me)); } },
    paused: { tweak: (d) => { d.tables.teams.find((t) => t.id === T.team).plan_status = "canceled"; } },
    oauth: { ticket: { actor: `oauth:client-1:${U.me}` } },
  };
  for (const [name, c] of Object.entries(cases)) {
    for (const route of ["session", "complete"]) {
      const d = db(c.ticket ?? {}, route === "session" ? null : demo, c.key ?? {});
      c.tweak?.(d);
      const res = await dropCall(dropRoutes(d)[route]);
      assert.deepEqual([res.status, res.body.error.code], [410, "drop_link_expired"], `${name} ${route}`);
      assert.equal(res.body.error.message, "This upload link has expired (links last 2 hours). Ask for a new link.", `${name} ${route}`);
      assert.deepEqual(d.storage.signedUploads, [], `${name} ${route}: no signed URL`);
      assert.equal(d.tables.upload_tickets[0].status, "pending", `${name} ${route}: nothing completed`);
      assert.equal(d.tables.uploads.some((u) => u.id === TID), false, `${name} ${route}`);
      assert.equal(d.tables.api_audit_log.length, 0, `${name} ${route}: no denial rows`);
    }
  }
});

test("a valid drop link keeps working (the key check passes for a live key)", async () => {
  const d = db({}, null);
  const res = await dropCall(dropRoutes(d).session);
  assert.deepEqual([res.status, res.body.data.team_name, d.storage.signedUploads.length], [200, "Studio", 1]);
});

test("drop completion is audited as the ticket's key, from the drop page", async () => {
  const d = db();
  await svc(d).completeDropUpload(TOKEN, { ip: null, userAgent: "browser", requestId: "r", channel: "rest" });
  const row = d.tables.api_audit_log.at(-1);
  assert.deepEqual([row.action, row.actor_kind, row.key_id, row.client_id, row.user_id, row.target_id, row.detail, row.channel],
    ["upload_completed", "api_key", KEY.mine, null, U.me, TID, "drop_page", "rest"]);
});

test("drop session on a failed ticket says why", async () => {
  const d = db({ status: "failed", failure_reason: "it is empty" }, null);
  await assert.rejects(svc(d).openDropSession(TOKEN, { ip: null, userAgent: null, requestId: "r" }),
    (e) => e.code === "upload_rejected" && /rejected and deleted: it is empty/.test(e.message));
});

test("complete on a website upload (no ticket) returns that upload", async () => {
  const out = plain(await svc(db()).completeUpload(testActor(), UP.ready));
  assert.deepEqual([out.id, out.status, out.usable], [UP.ready, "completed", true]);
});

test("the storage limit is re-checked with the real size: over it, the file is deleted and the ticket fails", async () => {
  const d = db();
  d.tables.uploads.find((u) => u.id === UP.ready).file_size = 25 * GB - 1000;
  await assert.rejects(svc(d).completeUpload(testActor(), TID), (e) => e.code === "upload_rejected" && /over its storage limit/.test(e.message));
  assert.deepEqual([d.storage.removed, d.tables.upload_tickets[0].status], [[`clips/${objectPath}`], "failed"]);
});

test("a ticket whose own reservation fills the limit still completes (its reservation is replaced, not added)", async () => {
  const d = db({ declared_size: GB });
  d.tables.uploads.find((u) => u.id === UP.ready).file_size = 24 * GB;
  assert.equal((await svc(d).completeUpload(testActor(), TID)).status, "completed");
});

test("an uploads row written by a run that took over the claim (23505) is accepted", async () => {
  const d = db();
  const realFetch = d.fetch;
  d.fetch = async (url, init) => {
    if (!d.tables.uploads.some((u) => u.id === TID)) {
      d.tables.uploads.push({ id: TID, team_id: T.team, user_id: U.me, bucket: "clips", file_path: objectPath, file_size: 65600, storage_deleted: false, created_at: iso(NOW) });
    }
    return realFetch(url, init);
  };
  assert.equal((await svc(d).completeUpload(testActor(), TID)).status, "completed");
  assert.deepEqual([d.tables.uploads.filter((u) => u.id === TID).length, d.tables.upload_tickets[0].status], [1, "completed"]);
});

test("a run that lost its claim deletes nothing: the ticket is failed first, the file removed only if that changed a row", async () => {
  const d = db({}, new TextEncoder().encode("not a video, and another run now holds the claim"));
  const realFetch = d.fetch;
  d.fetch = async (url, init) => {
    d.tables.upload_tickets[0].claimed_at = iso(NOW + 1000); // another run took the ticket over
    return realFetch(url, init);
  };
  await assert.rejects(svc(d).completeUpload(testActor(), TID), (e) => e.code === "upload_completing");
  assert.deepEqual([d.storage.removed, d.tables.upload_tickets[0].status], [[], "uploaded"]);
});

test("the sniff read has a timeout and refuses an oversized 206 before reading its body", async () => {
  const d = db();
  const signals = [];
  let pulled = 0;
  d.fetch = async (url, init = {}) => {
    signals.push(init.signal);
    const body = new ReadableStream({ pull(c) { pulled++; c.enqueue(demo); c.close(); } }, { highWaterMark: 0 });
    return new Response(body, { status: 206, headers: { "content-length": String(demo.length), "content-range": `bytes 0-${demo.length - 1}/${demo.length}` } });
  };
  await assert.rejects(svc(d).completeUpload(testActor(), TID), (e) => e.code === undefined && /more than asked/.test(e.message));
  assert.equal(pulled, 0, "the body was never read");
  assert.equal(typeof signals[0]?.aborted, "boolean", "the sniff fetch carries an AbortSignal");
  assert.equal(d.tables.upload_tickets[0].status, "pending");
});

test("drop routes read Authorization: Drop <token>", async () => {
  const d = db();
  const mocks = {};
  const complete = loadService("src/app/api/drop/complete/route.ts", d, { mocks });
  const res = await callRoute(complete.POST, { method: "POST", headers: { authorization: `Drop ${TOKEN}` } });
  assert.deepEqual([res.status, res.body.data.status], [200, "completed"]);
  const session = loadService("src/app/api/drop/session/route.ts", d, { mocks });
  const none = await callRoute(session.POST, { method: "POST" });
  assert.deepEqual([none.status, none.body.error.code], [401, "drop_link_invalid"]);
});
