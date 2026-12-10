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

test("an unknown tool throws UnknownToolError for the adapter", async () => {
  await assert.rejects(server(makeDb()).callTool(registry, "nope", {}, async () => mcpActor()), (e) => e.name === "UnknownToolError" && e.tool === "nope");
});

test("listTools: JSON Schemas, both titles, all four hints", () => {
  const [t] = plain(server(makeDb()).listTools(registry));
  assert.deepEqual(Object.keys(t).sort(), ["annotations", "description", "inputSchema", "name", "outputSchema", "title"]);
  assert.deepEqual(t.annotations, { title: "Read thing", ...hints });
  assert.equal(t.inputSchema.properties.id.format, "uuid");
});
