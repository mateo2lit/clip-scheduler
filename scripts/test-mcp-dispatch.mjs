// Run: node --test scripts/test-mcp-dispatch.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { z } from "zod";
import { makeDb, loadService, plain, KEY, UP } from "./apiFixtures.mjs";
import { mcpActor } from "./mcpFixtures.mjs";

const server = (db) => loadService("src/lib/mcp/server.ts", db);
const { ApiError } = loadService("src/lib/apiV1/errors.ts", makeDb());
const { parseJson } = loadService("src/lib/apiV1/parse.ts", makeDb());
const hints = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false };
const input = z.strictObject({ id: z.uuid() });
const registry = [
  { name: "read_thing", title: "Read thing", description: "Returns a thing by id.", annotations: hints, write: false, errors: [],
    input, output: z.object({ id: z.string() }), run: async (_a, args) => ({ data: { id: args.id }, text: `Thing ${args.id}.` }) },
  { name: "write_thing", title: "Write thing", description: "Writes a thing by id.", annotations: { ...hints, readOnlyHint: false }, write: true,
    errors: ["forbidden_mode"], input, output: z.object({ id: z.string() }),
    run: async () => { throw new ApiError("forbidden_mode", { action: "write things" }); } },
  { name: "bad_output", title: "Bad output", description: "Returns the wrong shape.", annotations: hints, write: false, errors: [],
    input: z.strictObject({}), output: z.object({ id: z.string() }), run: async () => ({ data: { nope: 1 }, text: "x" }) },
];
const call = async (db, name, args, actor = async () => mcpActor()) => plain(await server(db).callTool(registry, name, args, actor));
const consume = (db, bucket, max, window = 60) => db.client.rpc("api_rate_hit", { p_actor: `key:${KEY.mine}`, p_bucket: bucket, p_window_seconds: window, p_max: max, p_cost: max });

test("structuredContent over the data budget (64 KiB less the text's share) is internal_error, not a result over 64 KiB", async () => {
  const big = [{ name: "big_thing", title: "Big thing", description: "Returns a lot.", annotations: hints, write: false, errors: [],
    input: z.strictObject({}), output: z.object({ blob: z.string() }), run: async () => ({ data: { blob: "b".repeat(60_000) }, text: "漢".repeat(2_000) }) }];
  const out = plain(await server(makeDb()).callTool(big, "big_thing", {}, async () => mcpActor()));
  assert.deepEqual([out.isError, out.structuredContent.error.code], [true, "internal_error"]);
});

test("a call runs the tool and returns structuredContent plus text", async () => {
  const out = await call(makeDb(), "read_thing", { id: UP.ready });
  assert.deepEqual(out, { content: [{ type: "text", text: `Thing ${UP.ready}.` }], structuredContent: { id: UP.ready } });
});

test("bad arguments: validation_failed with exactly the REST message", async () => {
  const out = await call(makeDb(), "read_thing", { id: "nope" });
  const rest = await parseJson(new Request("https://x.test", { method: "POST", body: JSON.stringify({ id: "nope" }) }), input).catch((e) => e);
  assert.equal(out.isError, true);
  assert.deepEqual([out.structuredContent.error.code, out.structuredContent.error.message], ["validation_failed", rest.message]);
  assert.equal(out.structuredContent.error.details.issues[0].path, "id");
});

test("a key that fails to resolve becomes a tool error, not an exception", async () => {
  const out = await call(makeDb(), "read_thing", { id: UP.ready }, async () => { throw new ApiError("unauthorized", { reason: "revoked" }); });
  assert.deepEqual([out.isError, out.structuredContent.error.code], [true, "unauthorized"]);
  assert.match(out.content[0].text, /revoked/);
  assert.match(out.content[0].text, /Settings → AI & API/);
});

test("rate limits: 120 calls a minute for every tool, 30 for write tools, counted only where they apply", async () => {
  const db = makeDb();
  await consume(db, "write", 30);
  assert.equal((await call(db, "read_thing", { id: UP.ready })).isError, undefined, "reads ignore the write bucket");
  const w = await call(db, "write_thing", { id: UP.ready });
  assert.equal(w.structuredContent.error.code, "rate_limited");
  assert.match(w.structuredContent.error.message, /30 write requests per minute/);
  const db2 = makeDb();
  await consume(db2, "all", 120);
  assert.equal((await call(db2, "read_thing", { id: UP.ready })).structuredContent.error.code, "rate_limited");
  const db3 = makeDb();
  await call(db3, "read_thing", { id: UP.ready });
  const buckets = db3.calls.filter((c) => c.table === "rpc:api_rate_hit").map((c) => c.args[0][1].p_bucket);
  assert.deepEqual(buckets, ["all"]);
});

test("rate-limit database down: reads go through, write tools get rate_limit_unavailable", async () => {
  const db = makeDb();
  const down = { ...db, client: { ...db.client, rpc: async () => ({ data: null, error: { message: "down" } }) } };
  assert.equal((await call(down, "read_thing", { id: UP.ready })).isError, undefined);
  assert.equal((await call(down, "write_thing", { id: UP.ready })).structuredContent.error.code, "rate_limit_unavailable");
});

test("a service error keeps its code; an output that breaks the schema is internal_error", async () => {
  assert.equal((await call(makeDb(), "write_thing", { id: UP.ready })).structuredContent.error.code, "forbidden_mode");
  const bad = await call(makeDb(), "bad_output", {});
  assert.equal(bad.structuredContent.error.code, "internal_error");
  assert.match(bad.structuredContent.error.message, /req-test/);
});

// A registry of one read tool whose run is given; the dispatcher loaded with a console that records.
function oneTool(run, output = z.object({ id: z.string() })) {
  const logged = [];
  const recorder = { error: (...a) => logged.push(a), warn() {}, log() {}, info() {} };
  const srv = loadService("src/lib/mcp/server.ts", makeDb(), { console: recorder });
  const reg = [{ name: "one_tool", title: "One tool", description: "Runs one thing.", annotations: hints, write: false, errors: [],
    input: z.strictObject({}), output, run }];
  return { logged, call: async (getActor = async () => mcpActor()) => plain(await srv.callTool(reg, "one_tool", {}, getActor)) };
}

test("a run that throws: internal_error, no secret text, and only strings are logged", async () => {
  const t = oneTool(async () => { throw new Error("secret db password=hunter2"); });
  const out = await t.call();
  assert.deepEqual([out.isError, out.structuredContent.error.code], [true, "internal_error"]);
  assert.match(out.structuredContent.error.message, /req-test/);
  assert.doesNotMatch(JSON.stringify(out), /secret|hunter2/);
  assert.ok(t.logged.length > 0);
  for (const args of t.logged) for (const a of args) assert.equal(typeof a, "string", "an Error object is never logged");
});

test("getActor throwing a plain Error is internal_error, not an exception", async () => {
  const t = oneTool(async () => ({ data: { id: "x" }, text: "x" }));
  const out = await t.call(async () => { throw new Error("connection refused 10.0.0.1"); });
  assert.equal(out.structuredContent.error.code, "internal_error");
  assert.doesNotMatch(JSON.stringify(out), /10\.0\.0\.1/);
});

test("an extra key the output schema doesn't declare is stripped from structuredContent", async () => {
  const out = await oneTool(async () => ({ data: { id: "x", access_token: "SECRET" }, text: "x" })).call();
  assert.deepEqual(out.structuredContent, { id: "x" });
});

test("an output mismatch logs the tool name and the issue paths, never the values", async () => {
  const t = oneTool(async () => ({ data: { id: 4242, nested: { n: "Value-Secret" } }, text: "x" }),
    z.object({ id: z.string(), nested: z.object({ n: z.number() }) }));
  assert.equal((await t.call()).structuredContent.error.code, "internal_error");
  const line = t.logged.map((a) => a.join(" ")).join("\n");
  assert.match(line, /one_tool/);
  assert.match(line, /\bid\b/);
  assert.match(line, /nested\.n/);
  assert.doesNotMatch(line, /4242|Value-Secret/);
});

test("a result over 64 KiB in UTF-8 bytes is internal_error, logged by tool name only", async () => {
  const t = oneTool(async () => ({ data: { id: "漢".repeat(30_000) }, text: "x" })); // 30,000 characters, 90,000 bytes
  const out = await t.call();
  assert.equal(out.structuredContent.error.code, "internal_error");
  assert.doesNotMatch(JSON.stringify(out), /漢/);
  const line = t.logged.map((a) => a.join(" ")).join("\n");
  assert.match(line, /one_tool/);
  assert.doesNotMatch(line, /漢/);
});

test("an unknown tool throws UnknownToolError for the adapter", async () => {
  await assert.rejects(server(makeDb()).callTool(registry, "nope", {}, async () => mcpActor()), (e) => e.name === "UnknownToolError" && e.tool === "nope");
});

test("listTools: JSON Schemas, both titles, all four hints", () => {
  const [t] = plain(server(makeDb()).listTools(registry));
  assert.deepEqual(Object.keys(t).sort(), ["annotations", "description", "inputSchema", "name", "outputSchema", "title"]);
  assert.deepEqual(t.annotations, { title: "Read thing", ...hints });
  assert.equal(t.inputSchema.properties.id.format, "uuid");
});
