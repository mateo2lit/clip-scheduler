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

function groupDb(otherStatus) {
  const now = new Date().toISOString();
  return workerDb({
    due: [duePost({ group_id: "g1" })],
    account: teamAccount(),
    rowsForGroup: [
      { id: "p1", provider: "youtube", status: "posted", last_error: null, ig_container_created_at: now },
      { id: "p2", provider: "instagram", status: otherStatus, last_error: null, ig_container_created_at: null },
    ],
  });
}

test("Worker: no summary email while another row of the group awaits approval", async () => {
  const w = await loadWorker(groupDb("pending_approval"));
  await w.exports.GET(workerReq());
  assert.equal(w.calls.youtube.length, 1, "the due post itself was published");
  assert.equal(w.calls.summaries.length, 0);
});

test("Worker: the summary is sent once every row is finished", async () => {
  const w = await loadWorker(groupDb("posted"));
  await w.exports.GET(workerReq());
  assert.equal(w.calls.summaries.length, 1);
});
