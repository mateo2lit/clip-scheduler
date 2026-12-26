// Run: node --test scripts/test-upload-delete.mjs
// DELETE /api/uploads/[id]: a user can delete a video from storage, but never one that a post still
// has to publish or that a job is working on.
import test from "node:test";
import assert from "node:assert/strict";
import { loadTs, callRoute, nextServer, teamAuthAs, UPLOAD_COLUMNS } from "./harness.mjs";
import { fakeSupabase } from "./fakeSupabase.mjs";

const NOW = Date.parse("2026-12-26T12:00:00Z");
const ago = (minutes) => new Date(NOW - minutes * 60_000).toISOString();
const ID = "11111111-1111-4111-8111-111111111111";
const JOB = "22222222-2222-4222-8222-222222222222";
const video = (over = {}) => ({ id: ID, user_id: "u", team_id: "t", bucket: "clips", file_path: "t/1-a.mp4", file_size: 500,
  storage_deleted: false, render_status: null, render_started_at: null, ...over });

async function del({ upload = {}, posts = [], tables = {}, role = "member", userId = "u", id = ID, query = "", breakTable, removeError, uploads = [], onMark } = {}) {
  const main = video(upload);
  const fake = fakeSupabase({
    uploads: [main, ...uploads], scheduled_posts: posts.map((status, i) => ({ id: `p${i}`, upload_id: ID, status })),
    vertical_conversions: [], overlay_burn_jobs: [], ai_clip_burn_jobs: [], ai_clip_jobs: [], ...tables,
  }, { columns: { uploads: UPLOAD_COLUMNS }, objects: { [`clips/${main.file_path}`]: { size: 500 } } });
  const broken = { then: (resolve) => resolve({ data: null, error: { message: "timeout" } }) };
  const client = {
    ...fake.client,
    from(table) {
      if (table === breakTable) return new Proxy(broken, { get: (t, p) => (p === "then" ? t.then : () => client.from(table)) });
      const query = fake.client.from(table);
      if (table === "uploads" && onMark) {
        return new Proxy(query, { get: (t, p) => (p === "update" ? (v) => { if (v.storage_deleted) onMark(fake.tables); return t.update(v); } : t[p]) });
      }
      return query;
    },
    storage: { from: (b) => ({ ...fake.client.storage.from(b), ...(removeError ? { remove: async () => ({ error: { message: "refused" } }) } : {}) }) },
  };
  const route = loadTs("src/app/api/uploads/[id]/route.ts", { now: NOW, mocks: {
    "next/server": nextServer, "@/lib/supabaseAdmin": { supabaseAdmin: client }, "@/lib/teamAuth": teamAuthAs({ teamId: "t", userId, role }),
  } });
  const res = await callRoute(route.DELETE, { method: "DELETE", url: `https://clipdash.test/api/uploads/${id}${query}`, params: { id } });
  return { ...res, removed: fake.storage.removed, row: fake.tables.uploads.find((u) => u.id === ID) };
}
const kept = (r, status, message) => {
  assert.equal(r.status, status, JSON.stringify(r.body));
  assert.equal(r.body.ok, false);
  assert.deepEqual(r.removed, [], message);
  assert.equal(r.row.storage_deleted, false, message);
};

test("an unused or fully posted video is removed and marked, and its row stays", async () => {
  for (const posts of [[], ["posted", "posted"]]) {
    const r = await del({ posts });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.deepEqual({ ...r.body }, { ok: true, freed_bytes: 500 });
    assert.deepEqual(r.removed, ["clips/t/1-a.mp4"]);
    assert.equal(r.row.storage_deleted, true);
  }
  const again = await del({ upload: { storage_deleted: true } });
  assert.equal(again.status, 200);
  assert.deepEqual(again.removed, []);
});

test("a video with a post that hasn't finished is kept, whatever its status is called", async () => {
  for (const status of ["scheduled", "posting", "ig_processing", "draft", "pending_approval", "something_new"]) {
    const r = await del({ posts: ["posted", status], query: "?confirm=1" });
    kept(r, 409, status);
    assert.match(r.body.error, /hasn't gone out yet/);
    assert.equal(r.body.needs_confirm, undefined);
  }
});

test("a failed post needs a confirmation, because it can't be retried without the video", async () => {
  const ask = await del({ posts: ["failed", "posted"] });
  kept(ask, 409);
  assert.deepEqual([ask.body.needs_confirm, ask.body.failed_count], [true, 1]);
  assert.equal((await del({ posts: ["failed", "posted"], query: "?confirm=1" })).status, 200);
});

test("a video a job is working on is kept; a finished or dead job doesn't hold it", async () => {
  const job = (over) => ({ id: "j", team_id: "t", status: "pending", updated_at: ago(5), ...over });
  const cases = [
    ["vertical_conversions", { source_upload_id: ID, status: "processing" }],
    ["overlay_burn_jobs", { source_upload_id: ID, status: "burning" }],
    ["ai_clip_burn_jobs", { source_clip_path: "t/1-a.mp4", status: "burning" }],
  ];
  for (const [table, over] of cases) {
    kept(await del({ tables: { [table]: [job(over)] } }), 409, table);
    assert.equal((await del({ tables: { [table]: [job({ ...over, status: "done" })] } })).status, 200, table);
    assert.equal((await del({ tables: { [table]: [job({ ...over, updated_at: ago(400) })] } })).status, 200, table);
  }
  const clip = { upload: { file_path: `t/ai_${JOB}_0.mp4` } };
  kept(await del({ ...clip, tables: { ai_clip_jobs: [job({ id: JOB, status: "cutting" })] } }), 409);
  assert.equal((await del({ ...clip, tables: { ai_clip_jobs: [job({ id: JOB, status: "done" })] } })).status, 200);
  kept(await del({ upload: { render_status: "rendering", render_started_at: ago(3) } }), 409);
  assert.equal((await del({ upload: { render_status: "failed" } })).status, 200);
});

test("only the uploader, an owner or an admin can delete it, and only in their own team", async () => {
  kept(await del({ userId: "mate" }), 403);
  for (const role of ["owner", "admin"]) assert.equal((await del({ userId: "mate", role })).status, 200, role);
  kept(await del({ upload: { team_id: "t2" }, role: "owner" }), 404);
  kept(await del({ id: "not-an-id" }), 404);
  kept(await del({ upload: { file_path: "t2/1-a.mp4" }, role: "owner" }), 409);
});

test("when something can't be read or removed, nothing is deleted", async () => {
  for (const breakTable of ["scheduled_posts", "vertical_conversions", "ai_clip_burn_jobs"]) kept(await del({ breakTable }), 500, breakTable);
  kept(await del({ removeError: true }), 500);
});

test("a post made while the video is being deleted wins", async () => {
  kept(await del({ onMark: (tables) => tables.scheduled_posts.push({ id: "new", upload_id: ID, status: "scheduled" }) }), 409);
});

test("a job started while the video is being deleted wins", async () => {
  const start = (tables) => tables.vertical_conversions.push({ id: "new", team_id: "t", source_upload_id: ID, status: "pending", updated_at: ago(0) });
  kept(await del({ onMark: start }), 409);
});

test("conversions and overlay renders refuse a video that was removed from storage", async () => {
  for (const [file, table, body] of [["conversions", "vertical_conversions", { upload_id: ID }], ["overlay-burn", "overlay_burn_jobs", { sourceUploadId: ID, overlayConfig: {} }]]) {
    for (const storage_deleted of [true, false]) {
      const fake = fakeSupabase({ teams: [{ id: "t", plan: "creator", plan_status: "active" }], uploads: [video({ storage_deleted })], [table]: [] }, { columns: { uploads: UPLOAD_COLUMNS } });
      const route = loadTs(`src/app/api/${file}/route.ts`, { env: { GITHUB_PAT: "p" }, fetch: async () => new Response(null, { status: 204 }), mocks: {
        "next/server": nextServer, "@/lib/supabaseAdmin": { supabaseAdmin: fake.client }, "@/lib/teamAuth": teamAuthAs({ teamId: "t", userId: "u", role: "member" }),
      } });
      const res = await callRoute(route.POST, { method: "POST", body });
      assert.equal(res.status, storage_deleted ? 410 : 200, `${file} ${JSON.stringify(res.body)}`);
      assert.equal(fake.tables[table].length, storage_deleted ? 0 : 1);
      if (storage_deleted) assert.match(res.body.error, /removed from storage/);
    }
  }
});

test("a file that another upload still uses stays in storage", async () => {
  const r = await del({ uploads: [video({ id: "other" })] });
  assert.equal(r.status, 200);
  assert.deepEqual(r.removed, []);
  assert.equal(r.row.storage_deleted, true);
});
