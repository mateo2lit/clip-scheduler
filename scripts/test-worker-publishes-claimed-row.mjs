// Run: node --test scripts/test-worker-publishes-claimed-row.mjs
// The worker publishes the row as its claim returned it, not as the earlier batch read saw it:
// a post edited (and re-approved) between the read and the claim goes out with the new text.
import test from "node:test";
import assert from "node:assert/strict";
import { loadWorker, workerReq, fakeDb, eqArg, duePost, teamAccount } from "./harness.mjs";

/** A worker database whose due read returns `read` and whose claim returns `claimed` (null = nothing claimed). */
function raceDb(read, claimed) {
  return fakeDb({
    scheduled_posts: (q) => {
      if (q.payload?.status === "posting") return { data: claimed ? [{ ...claimed, status: "posting" }] : [], error: null };
      if (q.payload) return { data: [], error: null };
      if (q.ops.includes("lte")) return { data: [read], error: null };
      return { data: [], error: null };
    },
    uploads: (q) => (q.payload ? { data: null } : { data: { id: "up1", bucket: "clips", file_path: "t/x.mp4", file_size: 10, render_status: null } }),
    platform_accounts: (q) => (q.payload ? { data: null } : { data: teamAccount() }),
    notification_preferences: () => ({ data: null }),
  });
}

test("a row edited between the read and the claim is published with the text the claim returned", async () => {
  const before = duePost({ title: "Old title", description: "old caption" });
  const db = raceDb(before, { ...before, title: "New title", description: "new caption" });
  const { exports, calls } = await loadWorker(db);
  const body = await (await exports.POST(workerReq())).json();
  assert.equal(calls.youtube.length, 1);
  assert.equal(calls.youtube[0].title, "New title");
  assert.equal(calls.youtube[0].description, "new caption");
  assert.equal(body.results[0].ok, true);
  // The claim is the conditional update that returns the row.
  const claim = db.queries.find((q) => q.table === "scheduled_posts" && q.payload?.status === "posting");
  assert.equal(eqArg(claim, "id"), "p1");
  const arg = (op) => JSON.parse(JSON.stringify(claim.args.find(([o]) => o === op)));
  assert.deepEqual(arg("in"), ["in", "status", ["scheduled"]]);
  assert.deepEqual(arg("select"), ["select", "*"]);
});

test("a row that left scheduled between the read and the claim is not published", async () => {
  const db = raceDb(duePost({ title: "Old title" }), null);
  const { exports, calls } = await loadWorker(db);
  const body = await (await exports.POST(workerReq())).json();
  assert.equal(calls.youtube.length, 0);
  assert.equal(body.results[0].skipped, true);
  assert.ok(!db.queries.some((q) => q.table === "scheduled_posts" && (q.payload?.status === "posted" || q.payload?.status === "failed") && eqArg(q, "id") === "p1"));
});
