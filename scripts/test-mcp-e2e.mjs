// Run: node --test scripts/test-mcp-e2e.mjs
// upload → validate → create → get, through POST /api/mcp against the in-memory Supabase.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { callRoute, root } from "./harness.mjs";
import { emailMock, T, A, UP, KEY } from "./apiFixtures.mjs";
import { mcpDb, loadMcp } from "./mcpFixtures.mjs";
import { toolCall } from "./mcpClient.mjs";

const demo = new Uint8Array(fs.readFileSync(path.join(root, "public/clipdash-demo.mp4")));
const sc = (r) => { assert.notEqual(r.isError, true, r.content?.[0]?.text); return r.structuredContent; };

test("PUT path: create_upload → PUT → complete_upload → validate_post → create_post → get_post", async () => {
  const db = mcpDb(); const emails = emailMock();
  const route = loadMcp("src/app/api/mcp/route.ts", db, { emails }).POST;
  const call = (name, args) => toolCall(route, name, args);

  const ticket = sc(await call("create_upload", { filename: "demo.mp4", size_bytes: demo.length, content_type: "video/mp4" }));
  db.storage.objects.set(`clips/${T.team}/api/${ticket.id}.mp4`, { bytes: demo, contentType: "video/mp4" }); // the PUT
  const upload = sc(await call("complete_upload", { upload_id: ticket.id }));
  assert.deepEqual([upload.status, upload.width, upload.height], ["completed", 1080, 1920]);

  const post = { upload_id: ticket.id, caption: "End to end", targets: [{ account_id: A.ig }, { account_id: A.x1 }], schedule: { type: "now" } };
  const check = sc(await call("validate_post", post));
  assert.deepEqual([check.valid, check.approval_required, check.key_posts_remaining_today], [true, true, 200]);

  const created = await call("create_post", { ...post, idempotency_key: "e2e-0001-abcdef" });
  const out = sc(created);
  assert.deepEqual([out.waiting_for_approval, out.group.approval_required], [true, true]);
  assert.match(created.content[0].text, /nothing is published until the person who connected these accounts approves it at https:\/\/clipdash\.test\/approve\//);
  assert.deepEqual(emails.sent.map((m) => m.name), ["sendApprovalNeededEmail"]);

  const group = sc(await call("get_post", { group_id: out.group.group_id })).group;
  assert.deepEqual([group.status, group.posts.length], ["pending_approval", 2]);
  assert.ok(db.tables.scheduled_posts.every((r) => r.source === "mcp" && r.created_by_key_id === KEY.mine));
  assert.ok(db.tables.api_audit_log.some((r) => r.action === "post_created" && r.key_id === KEY.mine && r.channel === "mcp"));
  assert.ok(db.tables.api_audit_log.every((r) => r.channel === "mcp"), "every audit row from this flow is on channel mcp");
});

test("replay through the route: same idempotency_key, same group, no new rows", async () => {
  const db = mcpDb();
  const route = loadMcp("src/app/api/mcp/route.ts", db).POST;
  const args = { upload_id: UP.ready, caption: "Once", targets: [{ account_id: A.ig }], schedule: { type: "now" }, idempotency_key: "e2e-0002-abcdef" };
  const a = sc(await toolCall(route, "create_post", args));
  const b = sc(await toolCall(route, "create_post", args));
  assert.deepEqual([b.group.group_id, b.replayed, db.tables.scheduled_posts.length], [a.group.group_id, true, 1]);
});

test("drop-link path end to end: the person drops the file, the assistant sees it and posts", async () => {
  const db = mcpDb({ key: { mode: "auto" } });
  const route = loadMcp("src/app/api/mcp/route.ts", db).POST;
  const ticket = sc(await toolCall(route, "create_upload", { filename: "phone.mp4", size_bytes: demo.length, content_type: "video/mp4" }));
  assert.equal(sc(await toolCall(route, "get_upload", { upload_id: ticket.id })).status, "pending");
  db.storage.objects.set(`clips/${T.team}/api/${ticket.id}.mp4`, { bytes: demo, contentType: "video/mp4" }); // the browser PUT
  // The drop page's routes are 1a's publicRoute (channel "rest"), so its upload_completed audit row reads channel rest
  // even for a ticket made through MCP; this test asserts no channel for it.
  const drop = loadMcp("src/app/api/drop/complete/route.ts", db);
  const res = await callRoute(drop.POST, { method: "POST", headers: { authorization: `Drop ${ticket.browser_upload_url.split("#")[1]}` } });
  assert.equal(res.status, 200);
  assert.equal(sc(await toolCall(route, "get_upload", { upload_id: ticket.id })).status, "completed");
  const out = sc(await toolCall(route, "create_post", { upload_id: ticket.id, caption: "From my phone", targets: [{ account_id: A.bsky }],
    schedule: { type: "now" }, idempotency_key: "e2e-0003-abcdef" }));
  assert.deepEqual([out.group.status, out.waiting_for_approval], ["scheduled", false]);
});
