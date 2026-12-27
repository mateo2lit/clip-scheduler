// Run: node --test scripts/test-mcp-auth.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { loadService, testActor, plain, ENV, T, U, KEY, NOW, HOUR, iso } from "./apiFixtures.mjs";
import { mcpDb, RAW_KEY } from "./mcpFixtures.mjs";

const auth = (db, env = ENV) => loadService("src/lib/mcp/auth.ts", db, { env });
const req = (headers = {}) => new Request("https://clipdash.test/api/mcp", { method: "POST", headers });

test("no Authorization header: 401 with the REST message and a Bearer challenge", async () => {
  const db = mcpDb();
  const r = await auth(db).checkMcpDoor(req());
  assert.equal(r.ok, false);
  assert.equal(r.response.status, 401);
  assert.equal(r.response.headers.get("www-authenticate"), 'Bearer realm="ClipDash"');
  const body = await r.response.json();
  assert.deepEqual([body.jsonrpc, body.id, body.error.code, body.error.data], ["2.0", null, -32001, { code: "unauthorized", reason: "missing" }]);
  assert.match(body.error.message, /Authorization: Bearer cd_live_/);
  assert.equal(db.calls.length, 0);
});

test("a website login token: 401 with the web_session message", async () => {
  const r = await auth(mcpDb()).checkMcpDoor(req({ authorization: "Bearer eyJhbGciOiJIUzI1NiJ9.e30.x" }));
  assert.equal(r.response.status, 401);
  assert.match(r.response.headers.get("www-authenticate"), /error="invalid_token"/);
  assert.match((await r.response.json()).error.message, /not a website login token/);
});

test("any other token: 401 invalid", async () => {
  const r = await auth(mcpDb()).checkMcpDoor(req({ authorization: "Bearer sk-something" }));
  assert.equal(r.ok, false);
  assert.equal(r.response.status, 401);
  assert.equal(r.response.headers.get("www-authenticate"), 'Bearer realm="ClipDash", error="invalid_token"');
  const body = await r.response.json();
  assert.deepEqual(body.error.data, { code: "unauthorized", reason: "invalid" });
  assert.match(body.error.message, /This API key is not valid/);
});

test("another scheme (Basic): 401 with a plain challenge, no error=", async () => {
  const r = await auth(mcpDb()).checkMcpDoor(req({ authorization: "Basic xyz" }));
  assert.equal(r.response.status, 401);
  assert.equal(r.response.headers.get("www-authenticate"), 'Bearer realm="ClipDash"');
});

test("a lowercase bearer scheme with a cd_live_ key passes the door", async () => {
  assert.deepEqual(plain(await auth(mcpDb()).checkMcpDoor(req({ authorization: `bearer ${RAW_KEY}` }))), { ok: true });
});

test("the door and resolveActor read the same token from every header shape", async () => {
  // "ok" = the door lets it through and resolveActor resolves the stored key; otherwise both refuse with this reason.
  const table = [
    [`Bearer ${RAW_KEY}`, "ok"], [`bearer ${RAW_KEY}`, "ok"], [`BEARER ${RAW_KEY}`, "ok"], [`  Bearer   ${RAW_KEY}  `, "ok"],
    [`Bearer\t${RAW_KEY}`, "ok"], [undefined, "missing"], ["", "missing"], ["Bearer", "missing"], ["Bearer   ", "missing"],
    [RAW_KEY, "missing"], [`Basic ${RAW_KEY}`, "missing"], ["Bearer eyJhbGciOiJIUzI1NiJ9.e30.x", "web_session"],
    ["Bearer sk-something", "invalid"], [`Token ${RAW_KEY}`, "missing"],
  ];
  for (const [header, expected] of table) {
    const headers = header === undefined ? {} : { authorization: header };
    const a = auth(mcpDb());
    const door = await a.checkMcpDoor(req(headers));
    const actor = await a.resolveMcpActor(req(headers)).then(() => "ok", (e) => e.details?.reason);
    const doorSays = door.ok ? "ok" : (await door.response.json()).error.data.reason;
    assert.deepEqual([doorSays, actor], [expected, expected], JSON.stringify(header));
  }
});

test("Origin: the literal null, another scheme or another port is 403", () => {
  const a = auth(mcpDb());
  for (const origin of ["null", "http://clipdash.test", "https://clipdash.test:8443", "https://sub.clipdash.test"]) {
    assert.equal(a.checkOrigin(req({ origin }))?.status, 403, origin);
  }
});

test("a cd_live_ key passes the door without touching the database, even an unknown one", async () => {
  const db = mcpDb();
  assert.deepEqual(plain(await auth(db).checkMcpDoor(req({ authorization: `Bearer cd_live_${"Z".repeat(43)}` }))), { ok: true });
  assert.equal(db.calls.length, 0);
});

test("resolveMcpActor is Phase 1a's actor on channel mcp; a revoked key is unauthorized/revoked, audited as mcp", async () => {
  const a = plain(await auth(mcpDb()).resolveMcpActor(req({ authorization: `Bearer ${RAW_KEY}` })));
  assert.deepEqual([a.kind, a.userId, a.teamId, a.keyId, a.mode, a.channel], ["api_key", U.me, T.team, KEY.mine, "prepare", "mcp"]);
  const db = mcpDb({ key: { revoked_at: iso(NOW - HOUR) } });
  await assert.rejects(auth(db).resolveMcpActor(req({ authorization: `Bearer ${RAW_KEY}` })),
    (e) => e.code === "unauthorized" && e.details.reason === "revoked");
  assert.deepEqual([db.tables.api_audit_log.at(-1).detail, db.tables.api_audit_log.at(-1).channel], ["key_revoked", "mcp"]);
});

test("Origin: absent or the site's own origin is allowed; any other origin is 403", async () => {
  const a = auth(mcpDb());
  assert.equal(a.checkOrigin(req()), null);
  assert.equal(a.checkOrigin(req({ origin: "https://clipdash.test" })), null);
  const r = a.checkOrigin(req({ origin: "https://evil.test" }));
  assert.equal(r.status, 403);
  assert.equal(r.headers.get("access-control-allow-origin"), null);
});

test("the endpoint exists only while API_ACCESS_TEAM_IDS is set", () => {
  assert.equal(auth(mcpDb(), { ...ENV, API_ACCESS_TEAM_IDS: "" }).mcpEndpointEnabled(), false);
  assert.equal(auth(mcpDb(), { ...ENV, API_ACCESS_TEAM_IDS: "  " }).mcpEndpointEnabled(), false);
  assert.equal(auth(mcpDb(), { ...ENV, API_ACCESS_TEAM_IDS: "some-team" }).mcpEndpointEnabled(), true);
  assert.equal(auth(mcpDb()).mcpEndpointEnabled(), true);
});
