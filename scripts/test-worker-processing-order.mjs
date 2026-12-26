// Run: node --test scripts/test-worker-processing-order.mjs
// The worker's processing pass (rows waiting for Instagram/Bluesky/TikTok/YouTube processing)
// checks the oldest rows first, so with more than it reads per run none waits forever.
import test from "node:test";
import assert from "node:assert/strict";
import { loadWorker } from "./harness.mjs";
import { fakeSupabase } from "./fakeSupabase.mjs";

const ago = (min) => new Date(Date.now() - min * 60_000).toISOString();
const processing = (id, createdAt) => ({ id, user_id: "u", team_id: "t", upload_id: "up1", provider: "bluesky", status: "ig_processing",
  platform_account_id: "a1", title: "T", description: "", group_id: null, scheduled_for: ago(60), last_error: null,
  ig_container_id: `job-${id}`, ig_container_created_at: createdAt, source: "web", pending_since: null });

const MAX_CHECKS = 30;

async function checkedJobs(rows) {
  const d = fakeSupabase({
    scheduled_posts: rows,
    uploads: [{ id: "up1", team_id: "t", bucket: "clips", file_path: "t/x.mp4", file_size: 10, render_status: null, storage_deleted: false }],
    platform_accounts: [], notification_preferences: [],
  });
  const checked = [];
  const w = await loadWorker(d.client, {
    "@/lib/blueskyUpload": {
      checkBlueskyVideoJob: async (jobId) => (checked.push(jobId), { status: "processing" }),
      publishBlueskyVideoPost: async () => { throw new Error("not expected"); },
    },
  });
  await w.exports.GET(new Request("https://clipdash.test/api/worker/run-scheduled?token=s"));
  return checked;
}

test("the oldest processing rows are checked first", async () => {
  // Inserted newest first: an unordered read would return the newest every minute.
  const rows = Array.from({ length: MAX_CHECKS + 2 }, (_, i) => processing(`r${i + 1}`, ago((i + 1) / 10)));
  const oldestFirst = rows.map((r) => r.ig_container_id).reverse();
  assert.deepEqual(await checkedJobs(rows), oldestFirst.slice(0, MAX_CHECKS));
});

test("a row with no recorded start comes first (its age is unknown, so it is treated as oldest)", async () => {
  const rows = [5, 4, 3, 2, 1].map((n) => processing(`r${n}`, ago(n)));
  rows.push(processing("legacy", null));
  const checked = await checkedJobs(rows);
  assert.equal(checked[0], "job-legacy");
  assert.equal(checked.length, 6);
});
