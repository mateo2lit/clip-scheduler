// Run: node --test scripts/test-worker-time-budget.mjs
// The posting worker stops claiming new posts (and checking processing rows) 110 s into a run, so
// Vercel's 300 s limit never kills a post mid-upload. A post already claimed always finishes.
import test from "node:test";
import assert from "node:assert/strict";
import { loadWorker } from "./harness.mjs";
import { fakeSupabase } from "./fakeSupabase.mjs";

const ago = (min) => new Date(Date.now() - min * 60_000).toISOString();
const post = (id, over = {}) => ({ id, user_id: "u", team_id: "t", upload_id: "up1", provider: "youtube", status: "scheduled",
  platform_account_id: "a1", title: "T", description: "", group_id: null, youtube_settings: {}, privacy_status: "private",
  scheduled_for: ago(10), last_error: null, ig_container_created_at: null, source: "web", pending_since: null, ...over });

function db(posts) {
  return fakeSupabase({
    scheduled_posts: posts,
    uploads: [{ id: "up1", team_id: "t", bucket: "clips", file_path: "t/x.mp4", file_size: 10, render_status: null, storage_deleted: false }],
    platform_accounts: [{ id: "a1", provider: "youtube", team_id: "t", user_id: "u", refresh_token: "r", access_token: "a", platform_user_id: "did:plc:x", expiry: "2099-01-01T00:00:00Z" }],
    notification_preferences: [],
  }, { users: { u: { id: "u", email: "owner@example.test" } } });
}

/** A clock that only moves when `advance` is called. */
function clock() {
  let now = Date.now();
  class Clock extends Date {
    constructor(...a) { super(...(a.length ? a : [now])); }
    static now() { return now; }
  }
  return { Clock, advance: (ms) => { now += ms; } };
}

async function run(d, { query = "", uploadMs = 0, bskyCheckMs = 0 } = {}) {
  const { Clock, advance } = clock();
  const published = [];
  const w = await loadWorker(d.client, {
    "@/lib/youtubeUpload": {
      CATEGORY_IDS: {},
      uploadSupabaseVideoToYouTube: async (a) => { published.push(a); advance(uploadMs); return { youtubeVideoId: `yt${published.length}` }; },
    },
    "@/lib/blueskyUpload": {
      checkBlueskyVideoJob: async () => { advance(bskyCheckMs); return { status: "processing" }; },
      publishBlueskyVideoPost: async () => ({ uri: "at://p", accessJwt: "a", refreshJwt: "r" }),
    },
  }, { Date: Clock });
  const res = await w.exports.GET(new Request(`https://clipdash.test/api/worker/run-scheduled?token=s${query}`));
  return { published, body: await res.json() };
}

const statusOf = (d, id) => d.tables.scheduled_posts.find((r) => r.id === id).status;

test("stops claiming once 110 s have passed; the rest stay scheduled for the next run", async () => {
  const d = db(["a", "b", "c", "d", "e"].map((id, i) => post(id, { scheduled_for: ago(10 - i) })));
  // Each upload takes 30 s: claims at 0, 30, 60, 90 s; at 120 s the fifth is left alone.
  const { published, body } = await run(d, { uploadMs: 30_000 });
  assert.equal(published.length, 4);
  assert.deepEqual(["a", "b", "c", "d", "e"].map((id) => statusOf(d, id)), ["ig_processing", "ig_processing", "ig_processing", "ig_processing", "scheduled"]);
  assert.equal(statusOf(d, "e"), "scheduled");
  assert.equal(d.tables.scheduled_posts.find((r) => r.id === "e").ig_container_created_at, null);
  assert.equal(body.ok, true);
  assert.equal(body.stopped_early, true);
  assert.equal(body.left, 1);
});

test("a post claimed before the deadline is finished even when its upload runs past it", async () => {
  const d = db([post("a"), post("b", { scheduled_for: ago(5) })]);
  const { published, body } = await run(d, { uploadMs: 250_000 });
  assert.equal(published.length, 1);
  assert.equal(statusOf(d, "a"), "ig_processing", "uploaded; YouTube is processing it");
  assert.equal(statusOf(d, "b"), "scheduled");
  assert.equal(body.stopped_early, true);
});

test("a run that stays inside the budget reports nothing extra", async () => {
  const d = db([post("a"), post("b", { scheduled_for: ago(5) })]);
  const { published, body } = await run(d, { uploadMs: 10_000 });
  assert.equal(published.length, 2);
  assert.equal(body.stopped_early, undefined);
  assert.equal(body.left, undefined);
});

test("the retryFailed run stops claiming at the same deadline", async () => {
  const d = db([post("a", { status: "failed" }), post("b", { status: "failed", scheduled_for: ago(5) })]);
  const { published, body } = await run(d, { query: "&retryFailed=1", uploadMs: 111_000 });
  assert.equal(published.length, 1);
  assert.equal(statusOf(d, "b"), "failed");
  assert.equal(body.stopped_early, true);
});

test("the processing pass starts no new check after 45 s, and the due posts still go out", async () => {
  const processing = (id, min) => post(id, { provider: "bluesky", status: "ig_processing", ig_container_id: `job-${id}`, ig_container_created_at: ago(min) });
  const d = db([processing("p1", 3), processing("p2", 2), processing("p3", 1), post("due")]);
  // Each check takes 30 s: p1 at 0 s, p2 at 30 s; at 60 s p3 waits for the next run.
  const { published, body } = await run(d, { bskyCheckMs: 30_000 });
  assert.equal(published.length, 1);
  assert.equal(statusOf(d, "due"), "ig_processing", "sent to YouTube");
  assert.deepEqual(["p1", "p2", "p3"].map((id) => statusOf(d, id)), ["ig_processing", "ig_processing", "ig_processing"]);
  assert.equal(body.stopped_early, true);
  assert.equal(body.left, 1);
});

test("no post is claimed after the deadline, whatever used up the time", async () => {
  const d = db([post("p1", { provider: "bluesky", status: "ig_processing", ig_container_id: "job", ig_container_created_at: ago(3) }), post("due")]);
  const { published, body } = await run(d, { bskyCheckMs: 120_000 });
  assert.equal(published.length, 0);
  assert.equal(statusOf(d, "due"), "scheduled");
  assert.equal(body.left, 1);
});
