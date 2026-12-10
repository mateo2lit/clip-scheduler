// Run: node --test scripts/test-upload-file-cleanup.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { loadModule, fakeDb, nextServer, loadWorker, workerDb, workerReq, duePost, teamAccount, eqArg } from "./harness.mjs";

// rowsForGroup defaults to "this post's group is all posted", which the old per-group rule would delete on.
async function publishWith(rowsForUpload, { post = {}, upload = {}, rowsForGroup = [{ status: "posted" }] } = {}) {
  const db = workerDb({ due: [duePost(post)], account: teamAccount(), rowsForUpload, rowsForGroup, upload });
  const w = await loadWorker(db);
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

async function finishProcessing(rowsForUpload) {
  const processing = duePost({
    provider: "bluesky", status: "ig_processing", ig_container_id: "job1", ig_container_created_at: new Date().toISOString(),
  });
  const db = workerDb({ igProcessing: [processing], account: teamAccount({ platform_user_id: "did:plc:x" }), rowsForUpload });
  const w = await loadWorker(db);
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

test("an upload with an empty bucket still uses the worker's old fallback", async () => {
  const out = await publishWith([{ status: "posted" }], { upload: { bucket: "" } });
  assert.deepEqual(out.removed, [{ bucket: "uploads", paths: ["t/x.mp4"] }]);
});

// ── Nightly cleanup (refresh-tokens): rule unchanged, pinned ────────────────

async function nightly(statuses, opts = {}) {
  return (await nightlyRun(statuses, opts)).removed;
}

async function nightlyRun(statuses, {
  candidates = [{ upload_id: "up1" }],
  uploads = { up1: { bucket: "", file_path: "t/x.mp4" } },
} = {}) {
  const db = fakeDb({
    platform_accounts: () => ({ data: [{ id: "a", provider: "facebook", team_id: "t", expiry: "2099-01-01T00:00:00Z" }], error: null }),
    scheduled_posts: (q) => (q.ops.includes("in") ? { data: candidates, error: null }
      : { data: statuses.map((status) => ({ status })), error: null }),
    uploads: (q) => (q.payload ? { data: null, error: null } : { data: uploads[eqArg(q, "id")] ?? null, error: null }),
  });
  const route = loadModule("src/app/api/worker/refresh-tokens/route.ts", {
    "next/server": nextServer, "@/lib/supabaseAdmin": { supabaseAdmin: db },
    "@/lib/facebook": {}, "@/lib/instagram": {}, "@/lib/x": {}, "@/lib/linkedin": {}, "@/lib/blueskyUpload": {},
    "@/lib/pinterest": {}, "@/lib/email": { sendReconnectEmail: async () => {} },
    "@/lib/services/apiCleanup": { runApiCleanup: async () => ({ tickets_expired: 0, uploads_deleted: 0, groups_expired: 0, posts_expired: 0, rate_rows_pruned: 0, idempotency_rows_pruned: 0, audit_rows_pruned: 0, errors: [] }) },
  }, { env: { WORKER_SECRET: "s" } });
  await route.exports.GET(new Request("https://clipdash.test/api/worker/refresh-tokens?token=s"));
  return { db, removed: db.storageCalls.filter((c) => c.op === "remove") };
}

test("nightly: never deletes while any row for the upload is unfinished", async () => {
  for (const status of ["draft", "pending_approval", "scheduled", "posting", "ig_processing"]) {
    assert.deepEqual(await nightly(["posted", status]), [], status);
  }
});

test("nightly: still treats failed as finished after 7 days, with the same bucket fallback", async () => {
  const removed = await nightly(["posted", "failed"]);
  assert.deepEqual(removed.map((c) => [c.bucket, [...c.args[0]]]), [["uploads", ["t/x.mp4"]]]);
});

test("nightly: skips an upload whose file is already deleted and still deletes an eligible one", async () => {
  const { db, removed } = await nightlyRun(["posted"], {
    candidates: [{ upload_id: "gone" }, { upload_id: "up2" }],
    uploads: {
      gone: { bucket: "clips", file_path: "t/gone.mp4", storage_deleted: true },
      up2: { bucket: "clips", file_path: "t/new.mp4", storage_deleted: false },
    },
  });
  assert.deepEqual(removed.map((c) => [c.bucket, [...c.args[0]]]), [["clips", ["t/new.mp4"]]]);
  const marked = db.queries.filter((q) => q.table === "uploads" && q.payload?.storage_deleted === true).map((q) => eqArg(q, "id"));
  assert.deepEqual(marked, ["up2"]);
});

test("nightly: reads the newest candidates first with an explicit row limit", async () => {
  const { db } = await nightlyRun(["posted"]);
  const candidateQuery = db.queries.find((q) => q.table === "scheduled_posts" && q.ops.includes("in"));
  const order = candidateQuery.args.find(([op]) => op === "order");
  assert.equal(order?.[1], "scheduled_for");
  assert.equal(order?.[2]?.ascending, false);
  assert.equal(candidateQuery.args.find(([op]) => op === "limit")?.[1], 1000);
  const uploadRead = db.queries.find((q) => q.table === "uploads" && q.ops.includes("select"));
  assert.match(uploadRead.args.find(([op]) => op === "select")[1], /storage_deleted/);
});
