// Run: node --test scripts/test-upload-file-cleanup.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { loadWorker, workerDb, workerReq, duePost, teamAccount, eqArg } from "./harness.mjs";

// rowsForGroup defaults to "this post's group is all posted", which the old per-group rule would delete on.
async function publishWith(rowsForUpload, { post = {}, upload = {}, rowsForGroup = [{ status: "posted" }] } = {}) {
  // Facebook: a platform whose posts finish in the run that sends them.
  const db = workerDb({ due: [duePost({ provider: "facebook", ...post })], account: teamAccount({ page_id: "pg", page_access_token: "pt" }), rowsForUpload, rowsForGroup, upload });
  const w = await loadWorker(db, { "@/lib/facebookUpload": { uploadSupabaseVideoToFacebook: async () => ({ facebookVideoId: "fb1" }) } });
  await w.exports.GET(workerReq());
  return {
    removed: db.storageCalls.filter((c) => c.op === "remove").map((c) => ({ bucket: c.bucket, paths: [...c.args[0]] })),
    markedDeleted: db.queries.some((q) => q.table === "uploads" && q.payload?.storage_deleted === true && eqArg(q, "id") === "up1"),
  };
}

test("the file stays while another group still has a scheduled post on the same upload", async () => {
  const out = await publishWith([{ status: "posted" }, { status: "scheduled" }], { post: { group_id: "gA" } });
  assert.deepEqual(out.removed, []);
  assert.equal(out.markedDeleted, false);
});

test("the file stays when a row for the upload failed, so Retry can still publish it", async () => {
  const rows = [{ status: "posted" }, { status: "failed" }];
  assert.deepEqual((await publishWith(rows, { post: { group_id: "gA" }, rowsForGroup: rows })).removed, []);
});

test("the file stays while a draft or a post awaiting approval uses it", async () => {
  for (const status of ["draft", "pending_approval", "posting", "ig_processing"]) {
    assert.deepEqual((await publishWith([{ status: "posted" }, { status }])).removed, [], status);
  }
});

test("a post with no group no longer deletes at once", async () => {
  assert.deepEqual((await publishWith([{ status: "posted" }, { status: "scheduled" }], { post: { group_id: null } })).removed, []);
});

test("the file is deleted once every post of the upload, in every group, is posted", async () => {
  const out = await publishWith([{ status: "posted" }, { status: "posted" }]);
  assert.deepEqual(out.removed, [{ bucket: "clips", paths: ["t/x.mp4"] }]);
  assert.equal(out.markedDeleted, true);
});

test("nothing is deleted when the rows for the upload can't be read", async () => {
  for (const data of [null, [{ status: "posted" }]]) {
    // The error alone decides, even if some rows came back with it.
    const out = await publishWith(() => ({ data, error: { message: "read failed" } }));
    assert.deepEqual(out.removed, [], JSON.stringify(data));
    assert.equal(out.markedDeleted, false);
  }
});

test("nothing is deleted when the read of rows for the upload comes back empty", async () => {
  const out = await publishWith([]);
  assert.deepEqual(out.removed, []);
  assert.equal(out.markedDeleted, false);
});

async function finishProcessing(rowsForUpload, env = { NIGHTLY_FILE_CLEANUP: "on" }, post = {}, overrides = {}) {
  const processing = duePost({
    provider: "bluesky", status: "ig_processing", ig_container_id: "job1", ig_container_created_at: new Date().toISOString(), ...post,
  });
  const db = workerDb({ igProcessing: [processing], account: teamAccount({ platform_user_id: "did:plc:x" }), rowsForUpload });
  const w = await loadWorker(db, overrides, { env });
  await w.exports.GET(workerReq());
  return {
    published: w.calls.bluesky.length,
    removed: db.storageCalls.filter((c) => c.op === "remove").map((c) => ({ bucket: c.bucket, paths: [...c.args[0]] })),
    markedDeleted: db.queries.some((q) => q.table === "uploads" && q.payload?.storage_deleted === true),
  };
}

test("a post finishing processing keeps the file while another row for the upload isn't posted", async () => {
  const out = await finishProcessing([{ status: "posted" }, { status: "scheduled" }]);
  assert.equal(out.published, 1);
  assert.deepEqual(out.removed, []);
  assert.equal(out.markedDeleted, false);
});

test("a post finishing processing deletes the file once every row for the upload is posted", async () => {
  const out = await finishProcessing([{ status: "posted" }, { status: "posted" }]);
  assert.equal(out.published, 1);
  assert.deepEqual(out.removed, [{ bucket: "clips", paths: ["t/x.mp4"] }]);
  assert.equal(out.markedDeleted, true);
});

test("a post finishing processing keeps the file unless file cleanup is switched on", async () => {
  for (const env of [{}, { NIGHTLY_FILE_CLEANUP: "off" }, { NIGHTLY_FILE_CLEANUP: "true" }]) {
    const out = await finishProcessing([{ status: "posted" }, { status: "posted" }], env);
    assert.equal(out.published, 1);
    assert.deepEqual(out.removed, []);
    assert.equal(out.markedDeleted, false);
  }
});

test("a post added while the file is being cleaned up keeps it, and the mark is taken back", async () => {
  // The first look finds everything posted; by the second, somebody scheduled the video again.
  let looks = 0;
  const db = workerDb({ due: [duePost({ provider: "facebook" })], account: teamAccount({ page_id: "pg", page_access_token: "pt" }),
    rowsForUpload: () => ({ data: ++looks === 1 ? [{ status: "posted" }] : [{ status: "posted" }, { status: "scheduled" }] }) });
  const w = await loadWorker(db, { "@/lib/facebookUpload": { uploadSupabaseVideoToFacebook: async () => ({ facebookVideoId: "fb1" }) } });
  await w.exports.GET(workerReq());
  assert.equal(looks, 2);
  assert.deepEqual(db.storageCalls.filter((c) => c.op === "remove"), []);
  assert.deepEqual(db.queries.filter((q) => q.table === "uploads" && q.payload).map((q) => q.payload.storage_deleted), [true, false]);
});

const youtubeSays = (item) => ({ "@/lib/youtube": {
  getYouTubeOAuthClient: async () => ({}), getYouTubeApi: () => ({ videos: { list: async () => ({ data: { items: [item] } }) } }),
} });
const allPosted = [{ status: "posted" }, { status: "posted" }];

test("X, Pinterest and regular YouTube videos keep their own rule: deleted once every row is posted, whatever the switch says", async () => {
  const x = { "@/lib/xUpload": { checkXVideo: async () => ({ status: "ready" }), createXVideoPost: async () => ({ tweetId: "1" }) } };
  const pin = { "@/lib/pinterestUpload": { checkPinterestVideo: async () => ({ status: "ready" }), createPinterestPin: async () => ({ platform_post_id: "1" }) } };
  const accepted = youtubeSays({ status: { uploadStatus: "processed" } });
  for (const [post, overrides] of [[{ provider: "x" }, x], [{ provider: "pinterest", pinterest_settings: { board_id: "b" } }, pin], [{ provider: "youtube" }, accepted]]) {
    assert.deepEqual((await finishProcessing(allPosted, {}, post, overrides)).removed, [{ bucket: "clips", paths: ["t/x.mp4"] }], post.provider);
    assert.deepEqual((await finishProcessing([{ status: "posted" }, { status: "ig_processing" }], {}, post, overrides)).removed, [], post.provider);
  }
  assert.deepEqual((await finishProcessing(allPosted, {}, { provider: "youtube", youtube_settings: { is_short: true } }, accepted)).removed, [], "Shorts follow the switch");
});

test("the file of a YouTube video that YouTube never confirmed is kept", async () => {
  const slow = { provider: "youtube", ig_container_created_at: null };
  const out = await finishProcessing(allPosted, { NIGHTLY_FILE_CLEANUP: "on" }, slow, youtubeSays({ status: { uploadStatus: "uploaded" } }));
  assert.deepEqual(out.removed, []);
});

test("an upload with an empty bucket still uses the worker's old fallback", async () => {
  const out = await publishWith([{ status: "posted" }], { upload: { bucket: "" } });
  assert.deepEqual(out.removed, [{ bucket: "uploads", paths: ["t/x.mp4"] }]);
});

// The nightly 7-day cleanup (refresh-tokens) is tested in test-nightly-storage-cleanup.mjs.
