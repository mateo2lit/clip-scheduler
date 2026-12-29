// The real Scheduled retry routes against an in-memory database. No dispatches leave this process.
import test from "node:test";
import assert from "node:assert/strict";
import { callRoute, loadTs, nextServer, teamAuthAs } from "./harness.mjs";
import { emailMock } from "./apiFixtures.mjs";
import { fakeSupabase } from "./fakeSupabase.mjs";
import { RENDER_FAILED_MESSAGE, renderRetryTargets } from "../src/lib/renderGate.ts";

const NOW = Date.parse("2026-12-29T18:00:00Z");
const uploadId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const scheduled = new Date(NOW + 60_000).toISOString();
const old = new Date(NOW - 21 * 60_000).toISOString();
const post = (id, overrides = {}) => ({
  id, source:"web", team_id: "t", platform_account_id: "a", upload_id: uploadId, group_id: "g",
  status: "failed", last_error: RENDER_FAILED_MESSAGE, provider: "youtube", scheduled_for: scheduled, ...overrides,
});
const retryRender = { retry_render: uploadId };

function setup({ upload = {}, job = {}, onDispatch = async () => {} } = {}) {
  const db = fakeSupabase({
    scheduled_posts: [
      post("first"), post("second", { platform_account_id: "b", provider: "bluesky" }),
      post("provider", { last_error: "Platform refused this video." }),
      post("waiting", { status: "scheduled", last_error: null }),
      post("removed", { status: "canceled" }), post("different", { group_id: "other" }),
      post("other-team", { team_id: "other" }),
    ],
    platform_accounts: [{ id: "a", team_id: "t" }, { id: "b", team_id: "t" }],
    uploads: [
      { id: uploadId, team_id: "t", render_job_id: "original", render_status: "failed", storage_deleted: false,
        file_path: "t/finished.mp4", render_started_at: old, ...upload },
      { id: "source", team_id: "t", file_path: "t/src.mp4", bucket: "clips" },
    ],
    ai_clip_burn_jobs: [{
      id: "original", team_id: "t", status: "failed", source_clip_path: "t/src.mp4", source_job_id: "project",
      clip_index: 2, subtitle_data: [{ word: "edited" }], subtitle_style: { edit: { start: 3, end: 10 } },
      mode: "portrait_crop", created_at: old, updated_at: old, ...job,
    }],
  });
  const dispatched = [];
  const mocks = {
    "@/lib/email": emailMock().module,
    "next/server": nextServer, "@/lib/supabaseAdmin": { supabaseAdmin: db.client },
    "@/lib/teamAuth": teamAuthAs({ teamId: "t", userId: "u", role: "owner" }),
    "@/lib/aiClipBurn": { dispatchBurnWorkflow: async (inputs) => {
      dispatched.push(inputs);
      await onDispatch();
    } },
  };
  const route = name => loadTs(`src/app/api/${name}/route.ts`, { mocks, now: NOW });
  const patch = route("scheduled-posts/[id]/retry").PATCH;
  const retry = (id, body) => callRoute(patch, { method: "PATCH", params: { id }, body });
  const status = () => callRoute(route("uploads/render-status").GET, { url: `https://clipdash.test/?ids=${uploadId}` });
  const row = id => db.tables.scheduled_posts.find(p => p.id === id);
  return { db, row, retry, status, dispatched, upload: db.tables.uploads[0] };
}

test("one render per grouped upload, preserving edits, schedule, and unrelated failures", async () => {
  const { db, row, retry, dispatched, upload } = setup();
  const targets = renderRetryTargets(["first", "second", "waiting", "provider"].map(row), { [uploadId]: "failed" });
  assert.deepEqual([...targets], [[uploadId, "first"]]);
  assert.equal((await retry("first", retryRender)).status, 200);
  assert.equal(upload.render_status, "rendering");
  assert.equal(dispatched.length, 1);
  assert.equal(dispatched[0].upload_id, uploadId);
  assert.equal(dispatched[0].burn_job_id, upload.render_job_id);
  const [before, after] = db.tables.ai_clip_burn_jobs;
  for (const key of ["subtitle_data", "subtitle_style", "mode", "source_clip_path", "clip_index"]) {
    assert.deepEqual(after[key], before[key]);
  }
  for (const id of ["first", "second", "waiting"]) {
    assert.equal(row(id).status, "scheduled");
    assert.equal(row(id).scheduled_for, scheduled);
  }
  for (const id of ["different", "provider", "other-team"]) assert.equal(row(id).status, "failed");
  assert.equal(row("removed").status, "canceled");
  await retry("second", retryRender);
  assert.equal(dispatched.length, 1, "a late retry cannot dispatch twice");
});

test("a timed-out video can be retried before a waiting post is due", async () => {
  const { row, retry, status, dispatched } = setup({ upload: { render_status: "rendering" }, job: { status: "burning" } });
  const statuses = (await status()).body.statuses;
  assert.equal(statuses[uploadId], "failed");
  assert.deepEqual([...renderRetryTargets([row("waiting")], statuses)], [[uploadId, "waiting"]]);
  assert.equal((await retry("waiting", retryRender)).status, 200);
  assert.equal(dispatched.length, 1);
  assert.equal((await status()).body.statuses[uploadId], "rendering");
  assert.equal(row("waiting").scheduled_for, scheduled);
});

test("a refused dispatch leaves failed posts untouched and the same retry usable", async () => {
  let fail = true;
  const { retry, row, upload, dispatched } = setup({ onDispatch: async () => { if (fail) throw new Error("offline"); } });
  assert.equal((await retry("first", retryRender)).status, 502);
  assert.equal(upload.render_job_id, "original");
  assert.equal(upload.render_status, "failed");
  assert.equal(row("first").status, "failed");
  fail = false;
  assert.equal((await retry("first", retryRender)).status, 200);
  assert.equal(dispatched.length, 2);
  assert.equal(row("first").status, "scheduled");
});

test("only one overlapping retry wins the render claim", async () => {
  const { retry, dispatched } = setup();
  const results = await Promise.all([retry("first", retryRender), retry("second", retryRender)]);
  assert.ok(results.some(r => r.status === 200));
  assert.equal(dispatched.length, 1);
});

test("reject stale, removed and foreign targets; a single-post retry only restores its own row", async () => {
  const { row, retry, dispatched } = setup();
  assert.equal((await retry("other-team", retryRender)).status, 403);
  assert.equal((await retry("waiting", { retry_render: "wrong" })).status, 409);
  assert.equal((await retry("waiting")).status, 409);
  assert.equal((await retry("provider", retryRender)).status, 409);
  assert.equal((await retry("removed", retryRender)).status, 409);
  assert.equal(dispatched.length, 0);
  assert.equal((await retry("first")).status, 200);
  assert.equal(row("second").status, "failed");
  assert.equal(dispatched.length, 1);
  const gone = setup({ upload: { storage_deleted: true } });
  assert.equal((await gone.retry("first", retryRender)).status, 410);
  assert.equal(gone.dispatched.length, 0);
});


test("an unapproved destination still requires review after a grouped render retry",async()=>{
  const { row, retry, dispatched }=setup();
  Object.assign(row("second"),{source:"api",user_id:"u",approved_at:null,needs_choices:[]});
  assert.equal((await retry("first",retryRender)).status,200);
  assert.equal(dispatched.length,1);
  assert.equal(row("first").status,"scheduled");
  assert.equal(row("second").status,"pending_approval");
  assert.equal(row("different").status,"failed");
});
