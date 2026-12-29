// Run: node --test scripts/test-nightly-storage-cleanup.mjs
// The nightly 7-day storage cleanup (refresh-tokens), against an in-memory database that really
// filters and caps each select at 1,000 rows like Supabase.
import test from "node:test";
import assert from "node:assert/strict";
import { loadModule, nextServer, UPLOAD_COLUMNS } from "./harness.mjs";
import { fakeSupabase } from "./fakeSupabase.mjs";

const DAY = 86_400_000;
const ago = (days) => new Date(Date.now() - days * DAY).toISOString();
const uuid = (n) => `00000000-0000-4000-8000-${n.toString(16).padStart(12, "0")}`;

const upload = (id, over = {}) => ({ id, team_id: "t", bucket: "clips", file_path: `t/${id}.mp4`, file_size: 10, storage_deleted: false, ...over });
const post = (id, uploadId, status, days, over = {}) => ({ id, upload_id: uploadId, team_id: "t", status, scheduled_for: ago(days), ...over });

async function nightly({ uploads, posts, projects = [], maxRows = 1000, Date: DateImpl, cleanup = "on", onMark, removeError }) {
  const d = fakeSupabase({
    uploads,
    scheduled_posts: posts,
    ai_clip_jobs: projects,
    // One account not due for refresh, so the run reaches the cleanup after the refresh loop.
    platform_accounts: [{ id: "fb", provider: "facebook", team_id: "t", user_id: "u", access_token: "a", expiry: "2099-01-01T00:00:00Z" }],
    ai_clip_audio_chunks: [],
  }, { maxRows, columns: { uploads: UPLOAD_COLUMNS } });
  const client = { ...d.client, from: (table) => {
    const q = d.client.from(table);
    if (table !== "uploads" || !onMark) return q;
    return new Proxy(q, { get: (t, p) => (p === "update" ? (v) => { if (v.storage_deleted) onMark(d.tables); return t.update(v); } : t[p]) });
  } };
  if (removeError) client.storage = { from: () => ({ remove: async () => ({ data: null, error: removeError }) }) };
  const route = loadModule("src/app/api/worker/refresh-tokens/route.ts", {
    "next/server": nextServer, "@/lib/supabaseAdmin": { supabaseAdmin: client },
    "@/lib/facebook": {}, "@/lib/instagram": {}, "@/lib/x": {}, "@/lib/linkedin": {}, "@/lib/blueskyUpload": {},
    "@/lib/pinterest": {}, "@/lib/reconnectNotice": { maybeSendReconnectEmail: async () => {} }, "@/lib/nightlyJobAlert": { alertNightlyJob: async () => false },
  }, { env: { WORKER_SECRET: "s", NIGHTLY_FILE_CLEANUP: cleanup }, Date: DateImpl });
  const res = await route.exports.GET(new Request("https://clipdash.test/api/worker/refresh-tokens?token=s"));
  return { d, body: await res.json() };
}

const deletedFlag = (d, id) => d.tables.uploads.find((u) => u.id === id).storage_deleted;

const sourceJob = (n, changes={}) => ({
  id:uuid(n), team_id:uuid(77), source_file_path:uuid(77)+"/ai_source_"+uuid(n)+".mp4",
  status:"done", processing_path:"small", source_bucket:"clips", updated_at:ago(2),
  result_upload_ids:[uuid(100+n)], ...changes,
});

test("temporary sources: only closed projects with exact owned paths and no upload references qualify",async()=>{
  const projects = [
    sourceJob(1), sourceJob(2,{status:"failed", result_upload_ids:[]}),
    sourceJob(3,{status:"cutting"}), sourceJob(4,{source_bucket:"other"}),
    sourceJob(5,{processing_path:"large"}), sourceJob(6,{updated_at:ago(.5)}),
    sourceJob(7,{source_url:"https://example.test"}), sourceJob(8,{team_id:uuid(88)}),
    sourceJob(9,{result_upload_ids:[]}), sourceJob(10,{source_file_path:sourceJob(1).source_file_path}),
    sourceJob(11,{source_file_path:sourceJob(11).source_file_path+".bak"}), sourceJob(12),
  ];
  const uploads=[upload(uuid(112), {file_path:sourceJob(12).source_file_path})];
  const {d,body}=await nightly({uploads,posts:[],projects});
  assert.deepEqual(d.storage.removed.sort(),projects.slice(0,2).map(j=>"clips/"+j.source_file_path));
  assert.equal(body.storage_cleanup.errors,0);
  assert.deepEqual(d.tables.ai_clip_jobs.map(j=>j.source_file_path),projects.map((j,i)=>i<2?"":j.source_file_path));
});

test("temporary sources: a storage failure leaves references intact for a later cleanup",async()=>{
  const projects=[sourceJob(1),sourceJob(2,{status:"failed"})];
  const {d,body}=await nightly({uploads:[],posts:[],projects,removeError:{message:"try later"}});
  assert.equal(body.storage_cleanup.errors,1);
  assert.deepEqual(d.tables.ai_clip_jobs,projects);
});

test("uncleaned uploads are found behind 1,500 old ones already cleaned", async () => {
  const uploads = [];
  const posts = [];
  for (let i = 1; i <= 1500; i++) {
    uploads.push(upload(uuid(i), { storage_deleted: true }));
    posts.push(post(`c${i}`, uuid(i), "posted", 10));
  }
  // Older than every cleaned post, and later in id order: the old scan never reached them.
  for (const [n, status] of [[2001, "posted"], [2002, "failed"], [2003, "posted"]]) {
    uploads.push(upload(uuid(n)));
    posts.push(post(`u${n}`, uuid(n), status, 31));
  }
  const { d, body } = await nightly({ uploads, posts });
  assert.deepEqual(d.storage.removed.sort(), [2001, 2002, 2003].map((n) => `clips/t/${uuid(n)}.mp4`));
  for (const n of [2001, 2002, 2003]) assert.equal(deletedFlag(d, uuid(n)), true);
  assert.equal(body.storage_cleanup.files_deleted, 3);
  assert.equal(body.storage_cleanup.uploads_checked, 3);
  assert.equal(body.storage_cleanup.stopped_early, false);
});

test("pages through more uncleaned uploads than one page holds", async () => {
  const uploads = [];
  const posts = [];
  for (let i = 1; i <= 1203; i++) {
    uploads.push(upload(uuid(i)));
    // Most are still recent; every 100th is old and finished.
    posts.push(post(`p${i}`, uuid(i), "posted", i % 100 === 0 ? 9 : 1));
  }
  const { d, body } = await nightly({ uploads, posts });
  assert.equal(body.storage_cleanup.uploads_checked, 1203);
  assert.equal(d.storage.removed.length, 12);
  assert.equal(body.storage_cleanup.files_deleted, 12);
});

test("never deletes while any row for the upload is unfinished", async () => {
  for (const status of ["draft", "pending_approval", "scheduled", "posting", "ig_processing"]) {
    const { d } = await nightly({ uploads: [upload("up1")], posts: [post("a", "up1", "posted", 10), post("b", "up1", status, 9)] });
    assert.deepEqual([d.storage.removed, deletedFlag(d, "up1")], [[], false], status);
  }
});

test("only counts files and bytes unless the cleanup is switched on", async () => {
  const seed = { uploads: [upload("up1", { file_size: 1000 }), upload("up2", { file_size: 24 }), upload("new")],
    posts: [post("a", "up1", "posted", 10), post("b", "up2", "posted", 9), post("c", "new", "posted", 1)] };
  for (const cleanup of ["", "off", "true", undefined]) {
    const { d, body } = await nightly({ ...seed, ...(cleanup === undefined ? { cleanup: "ON" } : { cleanup }) });
    assert.deepEqual(d.storage.removed, [], String(cleanup));
    assert.equal(deletedFlag(d, "up1"), false);
    assert.deepEqual([body.storage_cleanup.files_due, body.storage_cleanup.bytes_due, body.storage_cleanup.files_deleted], [2, 1024, 0]);
    assert.ok(!JSON.stringify(body.storage_cleanup).includes("up1"));
  }
  const { d, body } = await nightly({ ...seed, cleanup: " on\n" });
  assert.equal(d.storage.removed.length, 2);
  assert.equal(body.storage_cleanup.files_deleted, 2);
});

test("a failed post keeps the video for 30 days after its scheduled time, so Retry still works", async () => {
  for (const [failed, removed] of [[8, 0], [29, 0], [31, 1]]) {
    const { d } = await nightly({ uploads: [upload("up1")], posts: [post("a", "up1", "posted", 60), post("b", "up1", "failed", failed)] });
    assert.equal(d.storage.removed.length, removed, `${failed} days`);
  }
  const undated = await nightly({ uploads: [upload("up1")], posts: [post("a", "up1", "posted", 60), post("b", "up1", "failed", 60, { scheduled_for: null })] });
  assert.equal(undated.d.storage.removed.length, 0);
});

test("treats failed as finished after 30 days, with the same bucket fallback", async () => {
  const { d } = await nightly({ uploads: [upload("up1", { bucket: "" })], posts: [post("a", "up1", "posted", 40), post("b", "up1", "failed", 31)] });
  assert.deepEqual(d.storage.removed, ["uploads/t/up1.mp4"]);
  assert.equal(deletedFlag(d, "up1"), true);
});

test("keeps the file while every post is younger than 7 days", async () => {
  const { d } = await nightly({ uploads: [upload("up1")], posts: [post("a", "up1", "posted", 6), post("b", "up1", "failed", 1)] });
  assert.deepEqual(d.storage.removed, []);
});

test("an upload with no posts at all is left alone (the API cleanup's rule covers it)", async () => {
  const { d } = await nightly({ uploads: [upload("up1", { created_at: ago(60) })], posts: [] });
  assert.deepEqual([d.storage.removed, deletedFlag(d, "up1")], [[], false]);
});

test("an upload already cleaned is not touched again", async () => {
  const { d } = await nightly({
    uploads: [upload("gone", { storage_deleted: true }), upload("up2")],
    posts: [post("a", "gone", "posted", 10), post("b", "up2", "posted", 10)],
  });
  assert.deepEqual(d.storage.removed, ["clips/t/up2.mp4"]);
});

test("an upload whose posts can't all be read in one answer is skipped, not deleted", async () => {
  // 1,000 posts for one upload: the read comes back capped, so its status set is not known.
  const posts = Array.from({ length: 1000 }, (_, i) => post(`p${i}`, "up1", "posted", 10));
  posts.push(post("late", "up1", "scheduled", -1));
  const { d, body } = await nightly({ uploads: [upload("up1")], posts });
  assert.deepEqual([d.storage.removed, deletedFlag(d, "up1")], [[], false]);
  assert.ok(body.storage_cleanup.errors >= 1);
});

test("stops starting new pages once the run's time is up, and says so", async () => {
  let now = Date.now();
  // Every clock read moves 60 s on, so the 240 s budget runs out early in the cleanup.
  class Clock extends Date {
    constructor(...a) { super(...(a.length ? a : [now])); }
    static now() { now += 60_000; return now; }
  }
  const uploads = Array.from({ length: 600 }, (_, i) => upload(uuid(i + 1)));
  const posts = uploads.map((u, i) => post(`p${i}`, u.id, "posted", 10));
  const { d, body } = await nightly({ uploads, posts, Date: Clock });
  assert.equal(body.storage_cleanup.stopped_early, true);
  assert.ok(d.storage.removed.length < 600);
});

test("a post scheduled while the cleanup runs keeps its video, and the upload is usable again", async () => {
  const { d, body } = await nightly({ uploads: [upload("up1")], posts: [post("a", "up1", "posted", 10)],
    onMark: (tables) => tables.scheduled_posts.push(post("new", "up1", "scheduled", -1)) });
  assert.deepEqual([d.storage.removed, deletedFlag(d, "up1")], [[], false]);
  assert.deepEqual([body.storage_cleanup.files_deleted, body.storage_cleanup.errors], [0, 0]);
});

test("a file Storage won't delete is unmarked and counted as an error", async () => {
  const { d, body } = await nightly({ uploads: [upload("up1")], posts: [post("a", "up1", "posted", 10)], removeError: { message: "down" } });
  assert.equal(deletedFlag(d, "up1"), false);
  assert.deepEqual([body.storage_cleanup.files_deleted, body.storage_cleanup.errors], [0, 1]);
});
