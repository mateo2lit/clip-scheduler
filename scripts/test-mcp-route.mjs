// Run: node --test scripts/test-mcp-route.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { ENV, KEY, NOW, HOUR, iso, T, U, A, UP } from "./apiFixtures.mjs";
import { mcpDb, loadMcp, RAW_KEY, MCP_PROTOCOL_PROFILE, SHAPE_ERRORS_OWNED } from "./mcpFixtures.mjs";
import { post, modern, legacySession, toolCall, MODERN } from "./mcpClient.mjs";

const routeOf = (db = mcpDb(), env = ENV) => loadMcp("src/app/api/mcp/route.ts", db, { env });
const POST_ = (db, env) => routeOf(db, env).POST;
const dualEra = MCP_PROTOCOL_PROFILE === "dual-era";
const TOOL_COUNT = 13;

test("no key: HTTP 401 whose body says how to send one", async () => {
  const res = await modern(POST_(), "tools/list", {}, { key: null });
  assert.equal(res.status, 401);
  assert.match(res.headers.get("www-authenticate"), /^Bearer realm="Clip Dash"/);
  assert.equal(res.body.error.data.code, "unauthorized");
  assert.match(res.body.error.message, /Authorization: Bearer cd_live_/);
});

test("a website login token: 401 with the web_session message", async () => {
  const res = await modern(POST_(), "tools/list", {}, { key: "eyJhbGciOiJIUzI1NiJ9.e30.x" });
  assert.equal(res.status, 401);
  assert.match(res.body.error.message, /not a website login token/);
});

test("GET and DELETE: 405 with Allow: POST", async () => {
  for (const m of ["GET", "DELETE"]) {
    const res = await routeOf()[m](new Request("https://clipdash.test/api/mcp", { method: m, headers: { authorization: `Bearer ${RAW_KEY}` } }));
    assert.deepEqual([res.status, res.headers.get("allow")], [405, "POST"], m);
  }
});

test("a foreign Origin: 403, and no CORS headers anywhere", async () => {
  const bad = await modern(POST_(), "tools/list", {}, { headers: { origin: "https://evil.test" } });
  assert.equal(bad.status, 403);
  const good = await modern(POST_(), "tools/list", {});
  assert.equal(good.headers.get("access-control-allow-origin"), null);
});

test("flag unset: 404 for every method", async () => {
  // REST answers 403 api_access_disabled here; /api/mcp stays invisible on purpose (Decision M14).
  const off = { ...ENV, API_ACCESS_TEAM_IDS: "" };
  assert.equal((await modern(POST_(mcpDb(), off), "tools/list", {})).status, 404);
  assert.equal((await routeOf(mcpDb(), off).GET(new Request("https://clipdash.test/api/mcp"))).status, 404);
});

test("a body over 256 KiB: 413", async () => {
  const res = await post(POST_(), "x".repeat(10), { authorization: `Bearer ${RAW_KEY}`, "content-length": String(300_000) });
  assert.equal(res.status, 413);
});

test("modern client: tools/list without initialize, and without a database call", { skip: !dualEra }, async () => {
  const db = mcpDb();
  const res = await modern(POST_(db), "tools/list", {});
  assert.equal(res.status, 200);
  assert.equal(res.body.result.tools.length, TOOL_COUNT);
  assert.equal(db.calls.length, 0);
  const disc = await modern(POST_(db), "server/discover", {});
  assert.ok(disc.body.result.supportedVersions.includes(MODERN));
  assert.equal(disc.body.result._meta["io.modelcontextprotocol/serverInfo"].name, "clipdash");
});

test("unsupported protocol version: a recognised error listing supported versions", { skip: !dualEra }, async () => {
  const res = await modern(POST_(), "tools/list", {}, { version: "1900-01-01" });
  assert.equal(res.status, 400);
  assert.equal(res.body.error.code, -32022);
  assert.ok(res.body.error.data.supported.includes(MODERN));
});

test("legacy 2025-06-18 client: initialize, then tools/list and tools/call with no session", async () => {
  const db = mcpDb();
  const s = await legacySession(POST_(db), { version: "2025-06-18" });
  assert.equal(s.init.status, 200);
  assert.equal(s.init.body.result.serverInfo.name, "clipdash");
  assert.equal(s.notified.status, 202);
  const list = await s.call("tools/list");
  assert.equal(list.body.result.tools.length, TOOL_COUNT);
  const call = await s.call("tools/call", { name: "get_workspace", arguments: {} });
  assert.equal(call.body.result.structuredContent.team.name, "Studio");
});

test("legacy 2025-03-26 client without an MCP-Protocol-Version header still works", async () => {
  const s = await legacySession(POST_(), { version: "2025-03-26", sendVersionHeader: false });
  assert.equal((await s.call("tools/list")).body.result.tools.length, TOOL_COUNT);
});

test("a revoked key connects, and each tool call explains the key was revoked", async () => {
  const db = mcpDb({ key: { revoked_at: iso(NOW - HOUR) } });
  const result = await toolCall(POST_(db), "list_accounts", {});
  assert.equal(result.isError, true);
  assert.match(result.content[0].text, /^Error unauthorized: This API key was revoked\./);
  assert.match(result.content[0].text, /Settings → AI & API/);
  assert.equal(db.tables.api_audit_log.at(-1).detail, "key_revoked");
});

test("an unknown cd_live_ key: the tool call says the key is not valid", async () => {
  const result = await toolCall(POST_(), "list_accounts", {}, { key: `cd_live_${"Q".repeat(43)}` });
  assert.match(result.content[0].text, /This API key is not valid/);
});

test("rate limit: the 121st tool call in a minute is a rate_limited tool error", async () => {
  const db = mcpDb();
  await db.client.rpc("api_rate_hit", { p_actor: `key:${KEY.mine}`, p_bucket: "all", p_window_seconds: 60, p_max: 120, p_cost: 120 });
  const result = await toolCall(POST_(db), "get_workspace", {});
  assert.match(result.content[0].text, /^Error rate_limited: Too many requests: this key may make 120 requests per minute/);
});

test("argument errors are validation_failed in Phase 1a's words", { skip: !SHAPE_ERRORS_OWNED }, async () => {
  const result = await toolCall(POST_(), "get_upload", { upload_id: "nope" });
  assert.match(result.content[0].text, /^Error validation_failed: The request is invalid: upload_id: /);
});

// ── Final fix wave: route hardening ──

const MCP_URL = "https://clipdash.test/api/mcp";
const BATCH_MESSAGE = "Batch requests are not supported. Send one request at a time.";
/** Headers of a modern tools/list call, without Content-Length. */
const listHeaders = () => ({ authorization: `Bearer ${RAW_KEY}`, "content-type": "application/json", accept: "application/json, text/event-stream",
  "mcp-protocol-version": MODERN, "mcp-method": "tools/list" });
const listBody = () => JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list", params: { _meta: {
  "io.modelcontextprotocol/protocolVersion": MODERN, "io.modelcontextprotocol/clientInfo": { name: "node-test", version: "1.0.0" },
  "io.modelcontextprotocol/clientCapabilities": {} } } });
/** A request whose body arrives as a stream (chunked: no Content-Length). */
const streamed = (stream, headers = listHeaders()) => new Request(MCP_URL, { method: "POST", headers, body: stream, duplex: "half" });

test("a JSON-RPC batch is refused with HTTP 400 before any tool runs", async () => {
  const db = mcpDb();
  const call = (n) => ({ jsonrpc: "2.0", id: n, method: "tools/call", params: { name: "create_post", arguments: {} } });
  const res = await post(POST_(db), [call(1), call(2)], { authorization: `Bearer ${RAW_KEY}` });
  assert.equal(res.status, 400);
  assert.deepEqual(res.body, { jsonrpc: "2.0", id: null, error: { code: -32600, message: BATCH_MESSAGE } });
  assert.equal(db.calls.length, 0, "no key lookup, rate limit or tool ran");
  // An empty batch too; without a key the door answers first.
  assert.equal((await post(POST_(db), [], { authorization: `Bearer ${RAW_KEY}` })).status, 400);
  assert.equal((await post(POST_(db), [call(1)], {})).status, 401);
});

test("a streamed body with no Content-Length over 256 KiB: 413, and reading stops at the limit", async () => {
  let pulls = 0;
  const endless = new ReadableStream({ pull(c) { pulls++; c.enqueue(new Uint8Array(65_536).fill(0x20)); } });
  const res = await POST_()(streamed(endless));
  assert.equal(res.status, 413);
  assert.equal((await res.json()).error.code, -32600);
  assert.ok(pulls <= 8, `read ${pulls} chunks of 64 KiB`);
});

test("a streamed body under the limit reaches the library intact", async () => {
  const text = listBody();
  const bytes = new TextEncoder().encode(text);
  const chunks = [bytes.slice(0, 10), bytes.slice(10, 50), bytes.slice(50)];
  const stream = new ReadableStream({ pull(c) { const next = chunks.shift(); if (next) c.enqueue(next); else c.close(); } });
  const res = await POST_()(streamed(stream));
  assert.equal(res.status, 200);
  assert.equal((await res.json()).result.tools.length, TOOL_COUNT);
});

test("an empty body and a non-JSON body: the library's parse error (HTTP 400, -32700), and no tool runs", async () => {
  for (const body of ["", "this is not json {"]) {
    const db = mcpDb();
    const res = await post(POST_(db), body, { authorization: `Bearer ${RAW_KEY}`, "mcp-protocol-version": MODERN });
    assert.equal(res.status, 400, JSON.stringify(body));
    assert.equal(res.body.jsonrpc, "2.0");
    assert.equal(res.body.error.code, -32700, JSON.stringify(body));
    assert.equal(db.calls.length, 0, "no key lookup, rate limit or tool ran");
    assert.equal(db.tables.api_audit_log.length, 0);
  }
});

test("multi-byte text (CJK and emoji) in a tool argument arrives intact, even split mid-character across chunks", async () => {
  const filename = "猫の動画 🎬🐈‍⬛ 最終版.mp4";
  const args = { filename, size_bytes: 1234, content_type: "video/mp4" };
  const db = mcpDb();
  const out = await toolCall(POST_(db), "create_upload", args);
  assert.notEqual(out.isError, true, out.content?.[0]?.text);
  assert.equal(db.tables.upload_tickets.at(-1).filename, filename);
  assert.equal(out.structuredContent.filename, filename);

  if (!dualEra) return;
  // The same call as a chunked stream whose chunk edges fall inside the emoji's four UTF-8 bytes.
  const text = JSON.stringify({ jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "create_upload", arguments: args, _meta: {
    "io.modelcontextprotocol/protocolVersion": MODERN, "io.modelcontextprotocol/clientInfo": { name: "node-test", version: "1.0.0" },
    "io.modelcontextprotocol/clientCapabilities": {} } } });
  const bytes = new TextEncoder().encode(text);
  const cut = bytes.indexOf(0xf0) + 2; // inside 🎬
  const chunks = [bytes.slice(0, cut), bytes.slice(cut, cut + 1), bytes.slice(cut + 1)];
  const stream = new ReadableStream({ pull(c) { const next = chunks.shift(); if (next) c.enqueue(next); else c.close(); } });
  const db2 = mcpDb();
  const res = await POST_(db2)(streamed(stream, { ...listHeaders(), "mcp-method": "tools/call", "mcp-name": "create_upload" }));
  assert.equal(res.status, 200);
  assert.equal(db2.tables.upload_tickets.at(-1).filename, filename);
});

const P = "00000000-0000-4000-8000-000000006001";
const G = "00000000-0000-4000-8000-000000006002";
const stored = (over = {}) => ({ id: P, group_id: G, team_id: T.team, user_id: U.me, upload_id: UP.ready, provider: "instagram",
  platform_account_id: A.ig, status: "scheduled", title: "", description: "old", privacy_status: "private", scheduled_for: iso(NOW + HOUR),
  needs_choices: [], source: "mcp", pending_since: null, approved_at: iso(NOW - HOUR), approved_by: U.me, created_at: iso(NOW - 2 * HOUR), ...over });

test("through the route: a read-only key calling a write tool gets forbidden_mode, and nothing is written", async () => {
  const db = mcpDb({ key: { mode: "read" } });
  const result = await toolCall(POST_(db), "create_post", { upload_id: UP.ready, caption: "Hi", targets: [{ account_id: A.ig }],
    schedule: { type: "now" }, idempotency_key: "route-0001-abcdef" });
  assert.equal(result.isError, true);
  assert.equal(result.structuredContent.error.code, "forbidden_mode");
  assert.match(result.content[0].text, /^Error forbidden_mode: /);
  assert.equal(db.tables.scheduled_posts.length, 0);
});

test("through the route: update_post, cancel_post and retry_post", async () => {
  const db = mcpDb({ scheduled_posts: [stored()] });
  const route = POST_(db);
  const updated = await toolCall(route, "update_post", { post_id: P, caption: "new" });
  assert.notEqual(updated.isError, true, updated.content?.[0]?.text);
  assert.deepEqual([updated.structuredContent.status, updated.structuredContent.caption, db.tables.scheduled_posts[0].description],
    ["pending_approval", "new", "new"]);
  const cancelled = await toolCall(route, "cancel_post", { post_id: P });
  assert.deepEqual(cancelled.structuredContent, { id: P, deleted: true });
  assert.equal(db.tables.scheduled_posts.length, 0);

  const failed = mcpDb({ scheduled_posts: [stored({ status: "failed", last_error: "boom", scheduled_for: iso(NOW - 30 * HOUR) })] });
  const retried = await toolCall(POST_(failed), "retry_post", { post_id: P });
  assert.notEqual(retried.isError, true, retried.content?.[0]?.text);
  assert.deepEqual([retried.structuredContent.status, failed.tables.scheduled_posts[0].scheduled_for], ["pending_approval", iso(NOW)]);
  assert.ok(failed.tables.api_audit_log.some((r) => r.action === "post_retried" && r.channel === "mcp"));
});

test("two requests with different keys never share an actor", async () => {
  const db = mcpDb({ key: { revoked_at: iso(NOW - HOUR) } });
  const route = POST_(db);
  const [bad, good] = await Promise.all([toolCall(route, "get_workspace", {}), toolCall(route, "get_workspace", {}, { key: `cd_live_${"Q".repeat(43)}` })]);
  assert.match(bad.content[0].text, /revoked/);
  assert.match(good.content[0].text, /not valid/);
});
