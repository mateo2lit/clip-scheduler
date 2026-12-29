// Run: node --test scripts/test-brand-assets-paths.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { loadModule, fakeDb, nextServer, teamAuthAs, eqArg } from "./harness.mjs";

const OWN = { id: "b1", name: "Logo", file_path: "t/brand/a.png", file_size: 1 };
const FOREIGN = { id: "b2", name: "Theirs", file_path: "t2/brand/b.png", file_size: 1 };

function setup(rows) {
  const db = fakeDb({
    brand_assets: (q) => {
      if (q.ops.includes("insert")) return { data: { id: "b-new" }, error: null };
      if (q.ops.includes("delete")) return { data: null, error: null };
      if (eqArg(q, "id")) return { data: rows.find((r) => r.id === eqArg(q, "id")) ?? null, error: null };
      return { data: rows, error: null };
    },
    "storage:createSignedUrl": (_b, p) => ({ data: { signedUrl: `https://signed.invalid/${p}` }, error: null }),
  });
  const mocks = { "next/server": nextServer, "@/lib/supabaseAdmin": { supabaseAdmin: db },
    "@/lib/teamAuth": teamAuthAs({ teamId: "t", userId: "u", role: "member" }),
    "@/lib/ownership": loadModule("src/lib/ownership.ts", {}).exports };
  return { db, list: loadModule("src/app/api/brand-assets/route.ts", mocks).exports,
    one: loadModule("src/app/api/brand-assets/[id]/route.ts", mocks).exports };
}

test("POST refuses a path outside the team's folder", async () => {
  const { db, list } = setup([]);
  const res = await list.POST(new Request("https://x", { method: "POST", body: JSON.stringify({ name: "x", filePath: "t2/brand/b.png" }) }));
  assert.equal(res.status, 403);
  assert.deepEqual(await res.json(), { ok: false, error: "That file isn't in your team's storage." });
  assert.ok(!db.queries.some((q) => q.ops.includes("insert")));
});

test("POST refuses a path that climbs out of the team's folder with encoded dots", async () => {
  const { db, list } = setup([]);
  const res = await list.POST(new Request("https://x", { method: "POST", body: JSON.stringify({ name: "x", filePath: "t/brand/%2e%2e/%2E%2e/t2/brand/b.png" }) }));
  assert.equal(res.status, 403);
  assert.deepEqual(await res.json(), { ok: false, error: "That file isn't in your team's storage." });
  assert.ok(!db.queries.some((q) => q.ops.includes("insert")));
});

test("POST saves a file in the team's brand folder", async () => {
  const { db, list } = setup([]);
  const res = await list.POST(new Request("https://x", { method: "POST", body: JSON.stringify({ name: "x", filePath: "t/brand/a.png" }) }));
  assert.equal(res.status, 200);
  assert.equal(db.queries.find((q) => q.ops.includes("insert")).payload.file_path, "t/brand/a.png");
});

test("GET signs and returns only the team's own files", async () => {
  const { db, list } = setup([OWN, FOREIGN]);
  const body = await (await list.GET(new Request("https://x"))).json();
  assert.deepEqual(body.assets.map((a) => a.file_path), ["t/brand/a.png"]);
  assert.deepEqual(db.storageCalls.map((c) => c.args[0]), ["t/brand/a.png"]);
});

test("DELETE never removes a file outside the team's folder", async () => {
  const { db, one } = setup([FOREIGN]);
  const res = await one.DELETE(new Request("https://x", { method: "DELETE" }), { params: Promise.resolve({ id: "b2" }) });
  assert.equal(res.status, 200);
  assert.ok(!db.storageCalls.some((c) => c.op === "remove"));
  assert.ok(db.queries.some((q) => q.table === "brand_assets" && q.ops.includes("delete")));
});

test("DELETE still removes the team's own file", async () => {
  const { db, one } = setup([OWN]);
  await one.DELETE(new Request("https://x", { method: "DELETE" }), { params: Promise.resolve({ id: "b1" }) });
  // Spread: the array was built inside the vm sandbox, so its prototype differs from this realm's.
  assert.deepEqual([...db.storageCalls.find((c) => c.op === "remove").args[0]], ["t/brand/a.png"]);
});
