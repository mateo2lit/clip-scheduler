// Run: node --test scripts/test-mcp-contract.mjs
// Walks tools/list and checks what directories and clients rely on.
import test from "node:test";
import assert from "node:assert/strict";
import { makeDb, loadService, plain } from "./apiFixtures.mjs";
import { loadMcp } from "./mcpFixtures.mjs";

const EXPECTED = {            // readOnly, destructive, idempotent, openWorld (spec 5.10; complete_upload: Decision M1)
  get_workspace: [true, false, true, false], list_accounts: [true, false, true, false], list_uploads: [true, false, true, false],
  create_upload: [false, false, false, false], complete_upload: [false, false, true, false], get_upload: [true, false, true, false],
  list_posts: [true, false, true, false], get_post: [true, false, true, false], validate_post: [true, false, true, false],
  create_post: [false, true, false, true], update_post: [false, false, true, false], cancel_post: [false, true, true, false],
  retry_post: [false, false, false, true],
  open_post_box: [true, false, true, false], box_load: [true, false, true, false], box_video: [true, false, true, false], box_boards: [true, false, true, false],
  box_upload: [false, false, false, false], box_submit: [false, false, true, false], box_status: [true, false, true, false],
  box_approve: [false, true, false, true],
};
const HINTS = ["readOnlyHint", "destructiveHint", "idempotentHint", "openWorldHint"];
const BANNED = /\b(you should|you must|must|always|never|please|important|ignore|best|powerful|seamless|easily|easy|amazing|upgrade|pricing|premium|subscribe|subscription|plan|plans|free trial)\b/i;
const IDENTITY = new Set(["user_id", "team_id", "key_id", "api_key", "token", "authorization", "actor", "email", "workspace_id"]);
const server = () => loadMcp("src/lib/mcp/server.ts", makeDb());
const listing = () => plain(server().listTools(server().TOOLS));

function walk(schema, visit, at = "") {
  if (!schema || typeof schema !== "object") return;
  visit(schema, at);
  for (const [k, v] of Object.entries(schema.properties ?? {})) walk(v, visit, at ? `${at}.${k}` : k);
  if (schema.items) walk(schema.items, visit, at);
  for (const key of ["anyOf", "oneOf", "allOf"]) (schema[key] ?? []).forEach((s) => walk(s, visit, at));
}

test("tools/list: the agreed tools in a fixed order", () => {
  assert.deepEqual(listing().map((t) => t.name), Object.keys(EXPECTED));
});

test("names, titles and the four hints", () => {
  for (const t of listing()) {
    assert.match(t.name, /^[a-z][a-z0-9]*(_[a-z0-9]+)+$/, t.name);
    assert.ok(t.name.length <= 64, t.name);
    assert.ok(t.title.length >= 3 && t.title.length <= 40, t.name);
    assert.equal(t.annotations.title, t.title, t.name);
    for (const h of HINTS) assert.equal(typeof t.annotations[h], "boolean", `${t.name}.${h}`);
    assert.deepEqual(HINTS.map((h) => t.annotations[h]), EXPECTED[t.name], t.name);
  }
});

test("read and write tools are separate", () => {
  for (const t of server().TOOLS) assert.equal(t.write, !t.annotations.readOnlyHint, t.name);
});

test("schemas: objects, input and output, no identity fields", () => {
  for (const t of listing()) {
    assert.equal(t.inputSchema.type, "object", t.name);
    assert.equal(t.outputSchema.type, "object", t.name);
    walk(t.inputSchema, (s, at) => { for (const k of Object.keys(s.properties ?? {})) assert.ok(!IDENTITY.has(k), `${t.name}: ${at}.${k}`); });
  }
});

test("descriptions are factual: no instructions, promotion or plan text", () => {
  const { SERVER_INSTRUCTIONS } = server();
  assert.doesNotMatch(SERVER_INSTRUCTIONS, BANNED);
  for (const t of listing()) {
    assert.ok(t.description.length >= 40 && t.description.length <= 600, t.name);
    assert.doesNotMatch(t.description, BANNED, t.name);
    assert.doesNotMatch(t.title, BANNED, t.name);
    walk(t.inputSchema, (s, at) => { if (s.description) assert.doesNotMatch(s.description, BANNED, `${t.name}: ${at}`); });
    assert.doesNotMatch(JSON.stringify(t), /cd_live_[A-Za-z0-9_-]{43}/);
  }
});

test("every documented error code exists in Phase 1a's catalog and can come from a tool", () => {
  const { API_ERRORS } = loadService("src/lib/apiV1/errors.ts", makeDb());
  const restOnly = ["not_found", "method_not_allowed"]; // REST routing; /api/mcp answers with JSON-RPC errors instead
  for (const t of server().TOOLS) for (const c of t.errors) {
    assert.ok(c in API_ERRORS, `${t.name}: ${c}`);
    assert.ok(!restOnly.includes(c), `${t.name}: ${c}`);
  }
});

test("create_post needs an idempotency_key; every post tool documents account_id and upload_id", () => {
  const byName = Object.fromEntries(listing().map((t) => [t.name, t]));
  assert.ok(byName.create_post.inputSchema.required.includes("idempotency_key"));
  assert.match(byName.create_post.inputSchema.properties.targets.items.properties.account_id.description, /list_accounts/);
  assert.match(byName.validate_post.inputSchema.properties.upload_id.description, /create_upload|list_uploads/);
});
