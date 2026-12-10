// Run: node --test scripts/test-harness.mjs
// The shared test harness: a vm loader that loads project modules for real and blocks
// unmocked externals, and an in-memory Supabase with real filtering.
import test from "node:test";
import assert from "node:assert/strict";
import { loadTs, nextServer } from "./harness.mjs";
import { fakeSupabase } from "./fakeSupabase.mjs";

const NOW = Date.parse("2026-12-09T12:00:00.000Z");

test("loadTs blocks an unmocked external import", () => {
  assert.throws(() => loadTs("src/lib/teamAuth.ts"), /Unmocked import blocked: next\/server/);
});

test("loadTs loads @/ project imports for real", () => {
  const db = fakeSupabase({}, { now: NOW });
  const route = loadTs("src/app/api/health/stuck-posts/route.ts", {
    now: NOW,
    mocks: { "next/server": nextServer, "@/lib/supabaseAdmin": { supabaseAdmin: db.client }, "@/lib/email": { sendStuckPostsAlertEmail: async () => {} } },
  });
  assert.equal(typeof route.GET, "function");
});

test("select filters, orders and limits", async () => {
  const db = fakeSupabase({ t: [{ id: "a", n: 1, s: "x" }, { id: "b", n: 2, s: "y" }, { id: "c", n: 3, s: "x" }] }, { now: NOW });
  const { data } = await db.client.from("t").select("*").eq("s", "x").gte("n", 1).order("n", { ascending: false }).limit(1);
  assert.deepEqual(data.map((r) => r.id), ["c"]);
  const { count } = await db.client.from("t").select("id", { count: "exact", head: true }).in("s", ["x", "y"]);
  assert.equal(count, 3);
  const { data: ors } = await db.client.from("t").select("*").or("s.eq.y,n.lt.2");
  assert.deepEqual(ors.map((r) => r.id).sort(), ["a", "b"]);
  const { data: nots } = await db.client.from("t").select("*").not("id", "in", "(a,b)");
  assert.deepEqual(nots.map((r) => r.id), ["c"]);
});

test("insert fills id and created_at, and enforces unique columns", async () => {
  const db = fakeSupabase({}, { now: NOW, unique: { k: [["h"]] } });
  const first = await db.client.from("k").insert({ h: "1" }).select().single();
  assert.match(first.data.id, /^[0-9a-f-]{36}$/);
  assert.equal(first.data.created_at, new Date(NOW).toISOString());
  const dup = await db.client.from("k").insert({ h: "1" });
  assert.equal(dup.error.code, "23505");
});

test("a conditional update touches only matching rows", async () => {
  const db = fakeSupabase({ p: [{ id: "1", status: "posting" }] }, { now: NOW });
  const { data } = await db.client.from("p").update({ status: "scheduled" }).eq("id", "1").in("status", ["pending_approval", "scheduled"]).select("id");
  assert.deepEqual(data, []);
  assert.equal(db.tables.p[0].status, "posting");
});

test("api_rate_hit allows up to max and a refusal does not consume quota", async () => {
  const db = fakeSupabase({}, { now: NOW });
  const hit = (cost = 1) => db.client.rpc("api_rate_hit", { p_actor: "k", p_bucket: "b", p_window_seconds: 60, p_max: 3, p_cost: cost });
  assert.equal((await hit(2)).data[0].remaining, 1);
  assert.equal((await hit(2)).data[0].allowed, false);
  const last = (await hit(1)).data[0];
  assert.deepEqual([last.allowed, last.remaining], [true, 0]);
  assert.equal(last.reset_at, "2026-12-09T12:01:00.000Z");
});

test("upload_ticket_claim claims a pending ticket once", async () => {
  const db = fakeSupabase({ upload_tickets: [{ id: "t1", status: "pending" }] }, { now: NOW });
  assert.equal((await db.client.rpc("upload_ticket_claim", { p_ticket_id: "t1" })).data.length, 1);
  assert.equal((await db.client.rpc("upload_ticket_claim", { p_ticket_id: "t1" })).data.length, 0);
});

test("storage: signed upload refuses an existing path; info, ranged fetch and remove work", async () => {
  const bytes = new Uint8Array([0, 0, 0, 24, 0x66, 0x74, 0x79, 0x70, 1, 2, 3, 4]);
  const db = fakeSupabase({}, { now: NOW, objects: { "clips/t/a.mp4": { bytes, contentType: "video/mp4" } } });
  const bucket = db.client.storage.from("clips");
  assert.ok((await bucket.createSignedUploadUrl("t/a.mp4")).error);
  assert.match((await bucket.createSignedUploadUrl("t/b.mp4")).data.signedUrl, /^https:\/\/supabase\.test\/storage\/v1\/object\/upload\/sign\/clips\/t\/b\.mp4\?token=/);
  assert.equal((await bucket.info("t/a.mp4")).data.size, 12);
  const { data } = await bucket.createSignedUrl("t/a.mp4", 60);
  const res = await db.fetch(data.signedUrl, { headers: { Range: "bytes=4-7" } });
  assert.equal(res.status, 206);
  assert.deepEqual([...new Uint8Array(await res.arrayBuffer())], [0x66, 0x74, 0x79, 0x70]);
  await bucket.remove(["t/a.mp4"]);
  assert.deepEqual(db.storage.removed, ["clips/t/a.mp4"]);
  assert.ok((await bucket.info("t/a.mp4")).error);
});
