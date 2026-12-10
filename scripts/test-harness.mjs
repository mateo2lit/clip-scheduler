// Run: node --test scripts/test-harness.mjs
// The shared test harness: a vm loader that loads project modules for real and blocks
// unmocked externals, and an in-memory Supabase with real filtering.
import test from "node:test";
import assert from "node:assert/strict";
import { loadTs, nextServer } from "./harness.mjs";
import { fakeSupabase } from "./fakeSupabase.mjs";
import { makeDb, T } from "./apiFixtures.mjs";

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

// ── Fix round 1: SQL NULL rules and PostgREST fidelity ──────────────────────
const nullRows = () => fakeSupabase({ t: [{ id: "a", s: "x", n: 1 }, { id: "b", s: null, n: null }, { id: "c", s: "y", n: 3 }] }, { now: NOW });
const ids = (r) => r.data.map((x) => x.id);

test("NULL: neq, gt, lt and friends never match a NULL column", async () => {
  const db = nullRows();
  assert.deepEqual(ids(await db.client.from("t").select("*").neq("s", "x")), ["c"]);
  assert.deepEqual(ids(await db.client.from("t").select("*").gt("n", 0)), ["a", "c"]);
  assert.deepEqual(ids(await db.client.from("t").select("*").lte("n", 3)), ["a", "c"]);
  assert.deepEqual(ids(await db.client.from("t").select("*").or("s.neq.x,n.gt.2")), ["c"]);
});

test("NULL: eq(col, null) matches nothing; is(col, null) does", async () => {
  const db = nullRows();
  assert.deepEqual(ids(await db.client.from("t").select("*").eq("s", null)), []);
  assert.deepEqual(ids(await db.client.from("t").select("*").is("s", null)), ["b"]);
  assert.deepEqual(ids(await db.client.from("t").select("*").or("s.is.null,n.eq.3")), ["b", "c"]);
});

test("NULL: in never matches NULL, even with a null element", async () => {
  const db = nullRows();
  assert.deepEqual(ids(await db.client.from("t").select("*").in("s", ["x", null])), ["a"]);
  assert.deepEqual(ids(await db.client.from("t").select("*").or("s.in.(y,null)")), ["c"]);
});

test("NULL: not(...) is false on a NULL column except not(col, \"is\", null)", async () => {
  const db = nullRows();
  assert.deepEqual(ids(await db.client.from("t").select("*").not("s", "eq", "x")), ["c"]);
  assert.deepEqual(ids(await db.client.from("t").select("*").not("s", "in", "(x)")), ["c"]);
  assert.deepEqual(ids(await db.client.from("t").select("*").not("n", "lt", 2)), ["c"]);
  assert.deepEqual(ids(await db.client.from("t").select("*").not("s", "is", null)), ["a", "c"]);
});

test("NULL: order puts NULLs last ascending, first descending, and honours nullsFirst", async () => {
  const db = nullRows();
  assert.deepEqual(ids(await db.client.from("t").select("*").order("n")), ["a", "c", "b"]);
  assert.deepEqual(ids(await db.client.from("t").select("*").order("n", { ascending: false })), ["b", "c", "a"]);
  assert.deepEqual(ids(await db.client.from("t").select("*").order("n", { nullsFirst: true })), ["b", "a", "c"]);
  assert.deepEqual(ids(await db.client.from("t").select("*").order("n", { ascending: false, nullsFirst: false })), ["c", "a", "b"]);
});

test("maybeSingle: several rows is PGRST116, zero rows is null without error", async () => {
  const db = nullRows();
  const many = await db.client.from("t").select("*").neq("id", "b").maybeSingle();
  assert.equal(many.data, null);
  assert.equal(many.error.code, "PGRST116");
  assert.equal(many.error.details, "Results contain 2 rows, application/vnd.pgrst.object+json requires 1 row");
  assert.equal(many.error.message, "JSON object requested, multiple (or no) rows returned");
  const none = await db.client.from("t").select("*").eq("id", "zz").maybeSingle();
  assert.deepEqual([none.data, none.error], [null, null]);
});

test("a singular mutation that hits several rows is refused and rolled back", async () => {
  const db = nullRows();
  const res = await db.client.from("t").update({ s: "z" }).in("id", ["a", "c"]).select().single();
  assert.equal(res.error.code, "PGRST116");
  assert.deepEqual(db.tables.t.map((r) => r.s), ["x", null, "y"]);
});

test("count without head is the total before limit and range", async () => {
  const db = nullRows();
  const res = await db.client.from("t").select("*", { count: "exact" }).order("id").range(0, 0);
  assert.deepEqual([ids(res), res.count], [["a"], 3]);
  const lim = await db.client.from("t").select("*", { count: "exact" }).limit(1);
  assert.equal(lim.count, 3);
});

test("rpc refuses parameters that are not the SQL function's p_* names", async () => {
  const db = fakeSupabase({}, { now: NOW });
  const wrong = await db.client.rpc("api_rate_hit", { actor: "k", bucket: "b", window_seconds: 60, max: 3 });
  assert.equal(wrong.error.code, "PGRST202");
  assert.equal(wrong.data, null);
  const extra = await db.client.rpc("upload_ticket_claim", { p_ticket_id: "t1", p_team_id: "x" });
  assert.equal(extra.error.code, "PGRST202");
  const missing = await db.client.rpc("api_approve_rows", { p_team_id: "t", p_rows: [] });
  assert.equal(missing.error.code, "PGRST202");
  const noCost = await db.client.rpc("api_rate_hit", { p_actor: "k", p_bucket: "b", p_window_seconds: 60, p_max: 3 });
  assert.equal(noCost.data[0].remaining, 2);
});

test("api_approve_rows returns false and changes nothing when an id is passed twice", async () => {
  const since = "2026-12-09T11:00:00.000Z";
  const db = fakeSupabase({ scheduled_posts: [{ id: "p1", team_id: "t", platform_account_id: "a1", status: "pending_approval", pending_since: since, scheduled_for: null }] }, { now: NOW });
  const row = { id: "p1", platform_account_id: "a1", pending_since: since, scheduled_for: "2026-12-10T00:00:00.000Z" };
  const res = await db.client.rpc("api_approve_rows", { p_team_id: "t", p_approved_by: "u", p_rows: [row, row] });
  assert.equal(res.data, false);
  assert.equal(db.tables.scheduled_posts[0].status, "pending_approval");
  const once = await db.client.rpc("api_approve_rows", { p_team_id: "t", p_approved_by: "u", p_rows: [row] });
  assert.equal(once.data, true);
});

test("api_approve_rows: an empty list is false; a row without scheduled_for keeps its stored time", async () => {
  const since = "2026-12-09T11:00:00.000Z";
  const stored = "2026-12-11T09:00:00.000Z";
  const db = fakeSupabase({ scheduled_posts: [{ id: "p1", team_id: "t", platform_account_id: "a1", status: "pending_approval", pending_since: since, scheduled_for: stored }] }, { now: NOW });
  const empty = await db.client.rpc("api_approve_rows", { p_team_id: "t", p_approved_by: "u", p_rows: [] });
  assert.equal(empty.data, false);
  for (const notArray of [null, {}, "x", 3]) {
    const res = await db.client.rpc("api_approve_rows", { p_team_id: "t", p_approved_by: "u", p_rows: notArray });
    assert.deepEqual([res.data, res.error], [false, null], "a non-array is false, not an error (as the SQL CASE)");
  }
  const res = await db.client.rpc("api_approve_rows", { p_team_id: "t", p_approved_by: "u", p_rows: [{ id: "p1", platform_account_id: "a1", pending_since: since }] });
  assert.equal(res.data, true);
  assert.deepEqual([db.tables.scheduled_posts[0].status, db.tables.scheduled_posts[0].scheduled_for], ["scheduled", stored]);
});

test("api_approve_rows: a row on another account, or with no account given, is false and changes nothing", async () => {
  const since = "2026-12-09T11:00:00.000Z";
  const db = fakeSupabase({ scheduled_posts: [{ id: "p1", team_id: "t", platform_account_id: "a1", status: "pending_approval", pending_since: since }] }, { now: NOW });
  for (const row of [{ id: "p1", platform_account_id: "a2", pending_since: since }, { id: "p1", pending_since: since }]) {
    assert.equal((await db.client.rpc("api_approve_rows", { p_team_id: "t", p_approved_by: "u", p_rows: [row] })).data, false);
  }
  assert.equal(db.tables.scheduled_posts[0].status, "pending_approval");
});

test("inserts get increasing created_at and deterministic ids", async () => {
  const make = async () => {
    const db = fakeSupabase({}, { now: NOW });
    await db.client.from("k").insert({ n: 1 });
    await db.client.from("k").insert([{ n: 2 }, { n: 3 }]);
    return db;
  };
  const a = await make();
  const b = await make();
  assert.deepEqual(a.tables.k.map((r) => r.created_at), [iso0(0), iso0(1), iso0(2)]);
  assert.deepEqual(a.tables.k.map((r) => r.id), b.tables.k.map((r) => r.id));
  assert.equal(new Set(a.tables.k.map((r) => r.id)).size, 3);
  for (const r of a.tables.k) assert.match(r.id, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  const { data } = await a.client.from("k").select("*").order("created_at", { ascending: false });
  assert.deepEqual(data.map((r) => r.n), [3, 2, 1]);
});
function iso0(ms) { return new Date(NOW + ms).toISOString(); }

test("column lists: unknown columns in insert, update and filters are PostgREST errors", async () => {
  const db = fakeSupabase({ k: [{ id: "1", a: 1 }] }, { now: NOW, columns: { k: ["id", "created_at", "a"] } });
  const ins = await db.client.from("k").insert({ a: 2, b: 3 });
  assert.equal(ins.error.code, "PGRST204");
  assert.equal(db.tables.k.length, 1);
  const upd = await db.client.from("k").update({ b: 1 }).eq("id", "1");
  assert.equal(upd.error.code, "PGRST204");
  const sel = await db.client.from("k").select("*").eq("b", 1);
  assert.equal(sel.error.code, "42703");
  const ord = await db.client.from("k").select("*").or("b.eq.1");
  assert.equal(ord.error.code, "42703");
  assert.equal((await db.client.from("free").insert({ anything: 1 })).error, null);
});

test("makeDb applies the migration's column lists to the new tables only", async () => {
  const db = makeDb();
  assert.equal((await db.client.from("api_keys").insert({ team_id: T.team, key_hash: "h", bogus: 1 })).error.code, "PGRST204");
  assert.equal((await db.client.from("api_rate_counters").insert({ actor: "a", bucket: "b", window_start: "w", count: 0 })).error, null);
  assert.equal(db.tables.api_rate_counters[0].id, undefined);
  assert.equal((await db.client.from("scheduled_posts").insert({ anything_goes: 1 })).error, null);
});

test("not(col, \"in\", array) is refused: PostgREST needs the \"(a,b)\" string", () => {
  const db = nullRows();
  assert.throws(() => db.client.from("t").select("*").not("s", "in", ["x"]), /not\(s, "in", …\) needs the PostgREST list string/);
});

test("unique constraints hold on update too", async () => {
  const db = fakeSupabase({ k: [{ id: "1", h: "a" }, { id: "2", h: "b" }] }, { now: NOW, unique: { k: [["h"]] } });
  const res = await db.client.from("k").update({ h: "a" }).eq("id", "2");
  assert.equal(res.error.code, "23505");
  assert.equal(db.tables.k[1].h, "b");
  assert.equal((await db.client.from("k").update({ h: "b" }).eq("id", "2")).error, null);
});
