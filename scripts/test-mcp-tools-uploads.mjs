// Run: node --test scripts/test-mcp-tools-uploads.mjs
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { callRoute, root } from "./harness.mjs";
import { T, U, UP, NOW, HOUR, iso, id } from "./apiFixtures.mjs";
import { mcpDb, mcpActor, toolHarness, loadMcp } from "./mcpFixtures.mjs";

const demo = new Uint8Array(fs.readFileSync(path.join(root, "public/clipdash-demo.mp4")));
const tools = (db) => toolHarness(db, "src/lib/mcp/tools/uploads.ts", "UPLOAD_TOOLS");
const start = (db) => tools(db)("create_upload", { filename: "demo.mp4", size_bytes: demo.length, content_type: "video/mp4" });
const putFile = (db, uploadId, bytes = demo) => db.storage.objects.set(`clips/${T.team}/api/${uploadId}.mp4`, { bytes, contentType: "video/mp4" });

test("create_upload explains both ways to send the file and how to confirm it", async () => {
  const out = await start(mcpDb());
  const u = out.structuredContent;
  assert.deepEqual([u.status, u.usable, u.expires_at], ["pending", false, iso(NOW + 2 * HOUR)]);
  assert.deepEqual([u.put.method, u.put.headers], ["PUT", { "Content-Type": "video/mp4" }]);
  assert.match(u.put.url, /object\/upload\/sign\/clips\//);
  assert.ok(u.curl.startsWith('curl -T "demo.mp4" '), u.curl);
  assert.match(u.resumable.endpoint, /\/storage\/v1\/upload\/resumable\/sign$/);
  assert.match(u.browser_upload_url, /^https:\/\/clipdash\.test\/drop#[A-Za-z0-9_-]{43}$/);
  const text = out.content[0].text;
  assert.match(text, new RegExp(`^Upload ${u.id} is waiting for "demo\\.mp4"`));
  assert.ok(text.includes(`Sending has to start by ${u.expires_at} (2 hours), and the upload has to be finished within 24 hours of now.`));
  assert.match(text, /1\. From a machine that has the file: HTTP PUT the bytes to put\.url/);
  assert.match(text, new RegExp(`call complete_upload with upload_id ${u.id}`));
  assert.ok(text.includes(`2. From a person's browser: ${u.browser_upload_url} opens a page`));
  assert.match(text, /get_upload with upload_id .* shows the status; "completed" with usable true means the video can be used in create_post\. A finished upload that no post uses is deleted after 7 days\./);
});

test("create_upload refusals keep Phase 1a's codes and messages", async () => {
  const db = mcpDb();
  const bad = await tools(db)("create_upload", { filename: "a.exe", size_bytes: 10, content_type: "application/octet-stream" });
  assert.equal(bad.structuredContent.error.code, "unsupported_file_type");
  const ro = await tools(db)("create_upload", { filename: "a.mp4", size_bytes: 10, content_type: "video/mp4" }, mcpActor({ mode: "read" }));
  assert.equal(ro.structuredContent.error.code, "forbidden_mode");
  const ctl = await tools(db)("create_upload", { filename: "a\u0000b.mp4", size_bytes: 10, content_type: "video/mp4" });
  assert.deepEqual([ctl.structuredContent.error.code, ctl.structuredContent.error.details.issues[0].path], ["validation_failed", "filename"]);
});

test("complete_upload: missing file first, then completed, then the same result again", async () => {
  const db = mcpDb();
  const { id: uid } = (await start(db)).structuredContent;
  const missing = await tools(db)("complete_upload", { upload_id: uid });
  assert.equal(missing.structuredContent.error.code, "upload_missing_file");
  assert.match(missing.content[0].text, /browser_upload_url; then call complete_upload/);
  putFile(db, uid);
  const done = await tools(db)("complete_upload", { upload_id: uid });
  assert.deepEqual([done.structuredContent.status, done.structuredContent.duration_seconds], ["completed", 8]);
  assert.match(done.content[0].text, /can be used as upload_id in create_post/);
  assert.deepEqual((await tools(db)("complete_upload", { upload_id: uid })).structuredContent, done.structuredContent);
});

test("after a browser-link upload, get_upload says completed without complete_upload", async () => {
  const db = mcpDb();
  const ticket = (await start(db)).structuredContent;
  assert.match((await tools(db)("get_upload", { upload_id: ticket.id })).content[0].text, /is waiting for its file/);
  putFile(db, ticket.id);
  const drop = loadMcp("src/app/api/drop/complete/route.ts", db);
  const res = await callRoute(drop.POST, { method: "POST", headers: { authorization: `Drop ${ticket.browser_upload_url.split("#")[1]}` } });
  assert.equal(res.status, 200);
  const after = await tools(db)("get_upload", { upload_id: ticket.id });
  assert.equal(after.structuredContent.status, "completed");
  assert.match(after.content[0].text, /is completed and can be used in create_post/);
});

test("get_upload: another team's upload does not exist", async () => {
  const out = await tools(mcpDb())("get_upload", { upload_id: UP.foreign });
  assert.equal(out.structuredContent.error.code, "upload_not_found");
  assert.match(out.content[0].text, /list_uploads lists usable uploads/);
});

test("get_upload: a completed upload whose video is still being processed is not usable, and says so", async () => {
  const db = mcpDb({ uploads: [{ id: id(46), team_id: T.team, user_id: U.me, bucket: "clips", file_path: `${T.team}/render.mp4`,
    file_size: 5, storage_deleted: false, render_status: "rendering", duration_seconds: null, width: null, height: null, created_at: iso(NOW) }] });
  const out = await tools(db)("get_upload", { upload_id: id(46) });
  assert.deepEqual([out.structuredContent.status, out.structuredContent.usable], ["completed", false]);
  assert.match(out.content[0].text, /is completed but cannot be used in a post right now/);
});

// ── Final fix wave (tasks 5-8 review) ──

const ticket = (n, over = {}) => ({ id: id(4700 + n), team_id: T.team, user_id: U.me, actor: "key:x", object_path: `${T.team}/api/${id(4700 + n)}.mp4`,
  filename: `clip-${n}.mp4`, declared_size: 1_000, content_type: "video/mp4", status: "pending", failure_reason: null, upload_id: null,
  human_token_hash: null, expires_at: iso(NOW + HOUR), claimed_at: null, completed_at: null, created_at: iso(NOW - HOUR), ...over });

test("get_upload: failed, expired and uploaded each say what happened and what to do next", async () => {
  const db = mcpDb({ upload_tickets: [
    ticket(1, { status: "failed", failure_reason: "The file is not a video" }),
    ticket(2, { status: "expired", expires_at: iso(NOW - 3 * HOUR), created_at: iso(NOW - 5 * HOUR) }),
    ticket(3, { status: "uploaded", claimed_at: iso(NOW) }),
  ] });
  const failed = await tools(db)("get_upload", { upload_id: id(4701) });
  assert.equal(failed.structuredContent.status, "failed");
  assert.equal(failed.content[0].text, `Upload ${id(4701)} failed: The file is not a video. create_upload starts a new upload.`);
  const expired = await tools(db)("get_upload", { upload_id: id(4702) });
  assert.equal(expired.structuredContent.status, "expired");
  assert.equal(expired.content[0].text, `Upload ${id(4702)} expired before a file arrived. create_upload starts a new upload.`);
  const uploaded = await tools(db)("get_upload", { upload_id: id(4703) });
  assert.equal(uploaded.structuredContent.status, "uploaded");
  assert.equal(uploaded.content[0].text, `Upload ${id(4703)} is being checked; this usually takes a few seconds.`);
});

test("list_uploads with nothing usable says how to start one", async () => {
  const db = mcpDb();
  db.tables.uploads = db.tables.uploads.filter((u) => u.team_id !== T.team);
  const out = await tools(db)("list_uploads", {});
  assert.deepEqual(out.structuredContent, { uploads: [], next_cursor: null });
  assert.equal(out.content[0].text, "No usable uploads. create_upload starts one.");
});

test("list_uploads text: whole lines only, within 2,000 characters, then how many more are in structuredContent", async () => {
  const uploads = Array.from({ length: 25 }, (_, n) => ({ id: id(4800 + n), team_id: T.team, user_id: U.me, bucket: "clips",
    file_path: `${T.team}/${"long-name-".repeat(12)}${n}.mp4`, file_size: 5, storage_deleted: false, render_status: null, created_at: iso(NOW - n * 1000) }));
  const out = await tools(mcpDb({ uploads }))("list_uploads", { limit: 25 });
  const text = out.content[0].text;
  assert.equal(out.structuredContent.uploads.length, 25);
  assert.ok(text.length <= 2_000, String(text.length));
  const lines = text.split("\n").filter((l) => l.startsWith("- "));
  assert.ok(lines.length > 0 && lines.length < 25);
  for (const l of lines) assert.match(l, / · uploaded \S+Z$/, "no line was cut");
  assert.equal(text.split("\n").at(-1), `… and ${25 - lines.length} more in structuredContent.uploads`);
});

test("list_uploads: page size 1-25, default 10, cursor passed through", async () => {
  const db = mcpDb({ uploads: [{ id: id(45), team_id: T.team, user_id: U.mate, bucket: "clips", file_path: `${T.team}/later.mp4`,
    file_size: 5, storage_deleted: false, render_status: null, created_at: iso(NOW) }] }); // set every column listUploads filters on (fake-db caveats)
  const first = await tools(db)("list_uploads", { limit: 1 });
  assert.deepEqual(first.structuredContent.uploads.map((u) => u.id), [id(45)]);
  const second = await tools(db)("list_uploads", { limit: 1, cursor: first.structuredContent.next_cursor });
  assert.deepEqual([second.structuredContent.uploads.map((u) => u.id), second.structuredContent.next_cursor], [[UP.ready], null]);
  assert.equal((await tools(db)("list_uploads", { limit: 26 })).structuredContent.error.code, "validation_failed");
  assert.equal((await tools(db)("list_uploads", {})).isError, undefined);
});
