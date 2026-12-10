// Run: node --test scripts/test-mcp-route.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { ENV, KEY, NOW, HOUR, iso } from "./apiFixtures.mjs";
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

test("two requests with different keys never share an actor", async () => {
  const db = mcpDb({ key: { revoked_at: iso(NOW - HOUR) } });
  const route = POST_(db);
  const [bad, good] = await Promise.all([toolCall(route, "get_workspace", {}), toolCall(route, "get_workspace", {}, { key: `cd_live_${"Q".repeat(43)}` })]);
  assert.match(bad.content[0].text, /revoked/);
  assert.match(good.content[0].text, /not valid/);
});
