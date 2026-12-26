// Run: node --test scripts/test-group-summary-pending.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { groupIsFinished, GROUP_UNFINISHED_STATUSES } from "../src/lib/groupSummary.ts";
import { loadWorker, workerDb, workerReq, duePost, teamAccount } from "./harness.mjs";

test("a group is unfinished while any row is scheduled, posting, processing or awaiting approval", () => {
  assert.deepEqual([...GROUP_UNFINISHED_STATUSES], ["scheduled", "posting", "ig_processing", "pending_approval"]);
  assert.equal(groupIsFinished([{ status: "posted" }, { status: "pending_approval" }]), false);
  assert.equal(groupIsFinished([{ status: "posted" }, { status: "failed" }]), true);
  assert.equal(groupIsFinished([{ status: "posted" }, { status: "draft" }]), true, "drafts unchanged");
});

// Facebook: a platform whose posts finish in the run that sends them.
async function loadFacebookWorker(db) {
  const sent = [];
  const w = await loadWorker(db, { "@/lib/facebookUpload": { uploadSupabaseVideoToFacebook: async (a) => (sent.push(a), { facebookVideoId: "fb1" }) } });
  return { ...w, sent };
}

function groupDb(otherStatus, due = [duePost({ group_id: "g1", provider: "facebook" })]) {
  const now = new Date().toISOString();
  return workerDb({
    due,
    account: teamAccount({ page_id: "pg", page_access_token: "pt" }),
    rowsForGroup: [
      { id: "p1", provider: "facebook", status: "posted", last_error: null, ig_container_created_at: now },
      { id: "p2", provider: "instagram", status: otherStatus, last_error: null, ig_container_created_at: null },
    ],
  });
}

test("Worker: no summary email while another row of the group awaits approval", async () => {
  const w = await loadFacebookWorker(groupDb("pending_approval"));
  await w.exports.GET(workerReq());
  assert.equal(w.sent.length, 1, "the due post itself was published");
  assert.equal(w.calls.summaries.length, 0);
});

test("Worker: the summary is sent once every row is finished", async () => {
  const w = await loadFacebookWorker(groupDb("posted"));
  await w.exports.GET(workerReq());
  assert.equal(w.calls.summaries.length, 1);
});

test("Worker: two posts of a group finishing at the same moment send one summary", async () => {
  const due = ["a1", "a2"].map((platform_account_id, i) => duePost({ id: `p${i + 1}`, group_id: "g1", provider: "facebook", platform_account_id }));
  const w = await loadFacebookWorker(groupDb("posted", due));
  await w.exports.GET(workerReq());
  assert.equal(w.sent.length, 2);
  assert.equal(w.calls.summaries.length, 1);
});
