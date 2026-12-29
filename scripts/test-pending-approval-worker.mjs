// Run: node --test scripts/test-pending-approval-worker.mjs
// Verifies Phase 0's worker-side handling of posts waiting for approval, against an in-memory
// database that really filters: a pending_approval row is never claimed or published (not even by
// ?retryFailed=1 or ?postId=), is never reported failed in a group summary, keeps its upload's file,
// and blocks the nightly cleanup of that upload.
import test from "node:test";
import assert from "node:assert/strict";
import { loadModule, loadWorker, nextServer } from "./harness.mjs";
import { fakeSupabase } from "./fakeSupabase.mjs";

const ago = (h) => new Date(Date.now() - h * 3_600_000).toISOString();
const post = (id, over = {}) => ({ id, user_id: "u", team_id: "t", upload_id: "up1", provider: "youtube", status: "scheduled",
  platform_account_id: "a1", title: "T", description: "", group_id: null, youtube_settings: {}, privacy_status: "private",
  scheduled_for: ago(1), last_error: null, ig_container_created_at: null, source: "web", pending_since: null, ...over });

function db(posts, extra = {}) {
  return fakeSupabase({
    scheduled_posts: posts,
    uploads: [{ id: "up1", team_id: "t", bucket: "clips", file_path: "t/x.mp4", file_size: 10, render_status: null, storage_deleted: false }],
    platform_accounts: [{ id: "a1", provider: "youtube", team_id: "t", user_id: "u", refresh_token: "r", access_token: "a", expiry: "2099-01-01T00:00:00Z" }],
    notification_preferences: [], teams: [{ id: "t", owner_id: "u" }], ai_clip_audio_chunks: [],
    ...extra,
  }, { users: { u: { id: "u", email: "owner@example.test" } } });
}

async function runWorker(d, query = "") {
  const w = await loadWorker(d.client);
  const res = await w.exports.GET(new Request(`https://clipdash.test/api/worker/run-scheduled?token=s${query}`));
  return { calls: w.calls, body: await res.json() };
}

const status = (d, id) => d.tables.scheduled_posts.find((r) => r.id === id).status;

test("a due pending_approval row is never claimed or published, whatever the worker is asked", async () => {
  for (const query of ["", "&retryFailed=1", "&postId=pend"]) {
    const d = db([post("pend", { status: "pending_approval", pending_since: ago(2), source: "api" })]);
    const { calls } = await runWorker(d, query);
    assert.equal(status(d, "pend"), "pending_approval", query);
    assert.equal(calls.youtube.length, 0, query);
  }
  // A scheduled row next to it is still published (the worker runs normally).
  const d = db([post("pend", { status: "pending_approval", source: "api" }), post("due")]);
  const { calls } = await runWorker(d);
  assert.deepEqual([status(d, "due"), status(d, "pend"), calls.youtube.length], ["ig_processing", "pending_approval", 1]);
});

test("a group with a pending row is not summarised, even when its other post fails; the pending row is not marked failed", async () => {
  const d = db([
    post("due", { group_id: "g1", platform_account_id: "missing" }),
    post("pend", { group_id: "g1", status: "pending_approval", source: "api", provider: "instagram" }),
  ]);
  const { calls, body } = await runWorker(d);
  assert.equal(body.results.find((r) => r.id === "due").ok, false);
  assert.equal(status(d, "due"), "failed");
  assert.equal(status(d, "pend"), "pending_approval");
  assert.equal(calls.summaries.length, 0);
  // With a finished row there instead, the same run sends the summary (so the check above is not vacuous).
  const control = db([post("due", { group_id: "g1", platform_account_id: "missing" }), post("done", { group_id: "g1", status: "posted", provider: "instagram" })]);
  assert.equal((await runWorker(control)).calls.summaries.length, 1);
});

test("publishing the other post of the upload never deletes the file a pending row still needs", async () => {
  // Sent earlier and now accepted by YouTube, which is when the worker looks at the file.
  const sent = { status: "ig_processing", ig_container_id: "yt-1", ig_container_created_at: ago(0) };
  const d = db([post("due", sent), post("pend", { status: "pending_approval", source: "api", provider: "instagram", group_id: "g2" })]);
  await runWorker(d);
  assert.equal(status(d, "due"), "posted");
  assert.deepEqual(d.storage.removed, []);
  assert.equal(d.tables.uploads[0].storage_deleted, false);
  // Without the pending row the file goes, so the check above is not vacuous.
  const alone = db([post("due", sent)]);
  await runWorker(alone);
  assert.deepEqual(alone.storage.removed, ["clips/t/x.mp4"]);
});

test("nightly cleanup: a pending row blocks the 7-day deletion of its upload's file", async () => {
  const nightly = async (pendingStatus) => {
    // The nightly run reaches the cleanup only when it has accounts to look at: one not due for refresh.
    const d = db([post("old", { status: "posted", scheduled_for: ago(24 * 10) }), post("other", { status: pendingStatus, scheduled_for: ago(24 * 31) })],
      { platform_accounts: [{ id: "fb", provider: "facebook", team_id: "t", user_id: "u", access_token: "a", expiry: "2099-01-01T00:00:00Z" }] });
    const route = loadModule("src/app/api/worker/refresh-tokens/route.ts", {
      "next/server": nextServer, "@/lib/supabaseAdmin": { supabaseAdmin: d.client },
      "@/lib/facebook": {}, "@/lib/instagram": {}, "@/lib/x": {}, "@/lib/linkedin": {}, "@/lib/blueskyUpload": {},
      "@/lib/pinterest": {}, "@/lib/reconnectNotice": { maybeSendReconnectEmail: async () => {} }, "@/lib/nightlyJobAlert": { alertNightlyJob: async () => false },
      "@/lib/services/apiCleanup": { runApiCleanup: async () => ({ errors: [] }) },
    }, { env: { WORKER_SECRET: "s", NIGHTLY_FILE_CLEANUP: "on" } });
    await route.exports.GET(new Request("https://clipdash.test/api/worker/refresh-tokens?token=s"));
    return d;
  };
  const blocked = await nightly("pending_approval");
  assert.deepEqual([blocked.storage.removed, blocked.tables.uploads[0].storage_deleted], [[], false]);
  // The same upload with a finished row instead is cleaned up, so the check above is not vacuous.
  const cleaned = await nightly("failed");
  assert.deepEqual([cleaned.storage.removed, cleaned.tables.uploads[0].storage_deleted], [["clips/t/x.mp4"], true]);
});
