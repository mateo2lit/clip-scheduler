// Run: node --test scripts/test-pending-approval-website.mjs
// Posts waiting for approval on the website: listed with a "needs approval" label and a link to
// the approval page, never shown or counted as scheduled, failed, posted or stuck.
// (Cancelling a pending post through DELETE /api/scheduled-posts/{id} is in test-pending-approval-writes.mjs.)
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { loadTs, root, callRoute, nextServer } from "./harness.mjs";
import { fakeSupabase } from "./fakeSupabase.mjs";
import { NOW, HOUR, iso } from "./apiFixtures.mjs";

const src = (rel) => fs.readFileSync(path.join(root, rel), "utf8");

test("Scheduled page: a group with a pending row is waiting for approval", () => {
  const { scheduledGroupStatus: s } = loadTs("src/lib/postGroupStatus.ts");
  assert.equal(s(["scheduled", "pending_approval"]), "pending_approval");
  assert.equal(s(["failed", "pending_approval"]), "pending_approval");
  assert.equal(s(["failed", "failed"]), "failed");
  assert.equal(s(["failed", "scheduled"]), "partial_failure");
  assert.equal(s(["ig_processing", "scheduled"]), "posting");
  assert.equal(s(["scheduled"]), "scheduled");
  const page = src("src/app/scheduled/page.tsx");
  assert.match(page, /\.in\("status", \["scheduled", "pending_approval", "posting", "ig_processing", "failed"\]\)/);
  assert.match(page, /\/approve\/\$\{group\.groupId\}/);
  assert.match(page, /scheduledGroupStatus\(posts\.map\(\(p\) => p\.status\)\)/);
});

test("Calendar: lists pending groups, labels them and offers review", () => {
  const types = loadTs("src/app/calendar/types.ts");
  const g = types.groupPosts([{ id: "1", group_id: "g", status: "scheduled", scheduled_for: iso(NOW) }, { id: "2", group_id: "g", status: "pending_approval", scheduled_for: iso(NOW) }]);
  assert.equal(g[0].status, "pending_approval");
  assert.equal(types.groupPosts([{ id: "3", group_id: null, status: "failed", scheduled_for: iso(NOW) }])[0].status, "failed");
  assert.equal(types.STATUS_META.pending_approval.label, "Needs approval");
  assert.match(src("src/app/calendar/page.tsx"), /\.in\("status", \["scheduled", "pending_approval", "ig_processing", "posted", "failed"\]\)/);
  const popover = src("src/app/calendar/components/PostPopover.tsx");
  assert.match(popover, /group\.status === "pending_approval"/);
  assert.match(popover, /\/approve\/\$\{group\.groupId\}/);
  // Pending groups can't be dragged to a new time (reschedule moves only scheduled rows anyway).
  for (const f of ["DayCell", "TimeSlot"]) assert.match(src(`src/app/calendar/components/${f}.tsx`), /const canDrag = group\.status === "scheduled";/);
});

test("Scheduled and Calendar show a retried post with the status the server gave it", () => {
  assert.match(src("src/app/scheduled/page.tsx"), /j\.status === "pending_approval"/);
  assert.match(src("src/app/calendar/components/PostPopover.tsx"), /j\.status === "pending_approval"/);
});

test("Dashboard counts posts waiting for approval and links to them", () => {
  const page = src("src/app/dashboard/page.tsx");
  assert.match(page, /\.eq\("status", "pending_approval"\)/);
  assert.match(page, /waiting for your approval/);
});

test("queue slots taken by posts waiting for approval are not offered again", () => {
  assert.match(src("src/app/api/queue/next-slot/route.ts"), /\.in\("status", \["scheduled", "pending_approval"\]\)/);
});

test("stuck-posts alert: posts waiting for approval are never counted as stuck", async () => {
  const overdue = (id, status) => ({ id, status, scheduled_for: iso(NOW - 5 * HOUR), upload_id: null });
  const run = async (rows) => {
    const db = fakeSupabase({ scheduled_posts: rows, uploads: [], system_alerts: [{ key: "stuck_posts", last_sent_at: iso(NOW - 48 * HOUR) }] }, { now: NOW });
    const route = loadTs("src/app/api/health/stuck-posts/route.ts", { now: NOW,
      mocks: { "next/server": nextServer, "@/lib/supabaseAdmin": { supabaseAdmin: db.client }, "@/lib/email": { sendStuckPostsAlertEmail: async () => {} } } });
    return (await callRoute(route.GET)).body;
  };
  assert.equal((await run([overdue("a", "pending_approval"), overdue("b", "pending_approval")])).stuck, 0);
  assert.equal((await run([overdue("a", "pending_approval"), overdue("b", "scheduled")])).stuck, 1);
});

test("verified unchanged: the worker claims only scheduled rows; lists and counts of other statuses leave pending rows out", () => {
  const worker = src("src/app/api/worker/run-scheduled/route.ts");
  assert.match(worker, /const statuses = retryFailed \? \["scheduled", "failed"\] : \["scheduled"\];/);
  assert.match(worker, /const claimStatuses = retryFailed \? \["scheduled", "failed"\] : \["scheduled"\];/);
  assert.match(src("src/app/api/health/stuck-posts/route.ts"), /\.eq\("status", "scheduled"\)/);
  assert.match(worker + src("src/lib/groupSummary.ts"), /pending_approval/, "Phase 0 item 12 must be merged");
  assert.match(src("src/app/drafts/page.tsx"), /\.eq\("status", "draft"\)/);
  assert.match(src("src/app/posted/page.tsx"), /\.eq\("status", "posted"\)/);
  assert.match(src("src/app/uploads/page.tsx"), /\.eq\("status", "draft"\)/, "the composer loads drafts only");
  assert.match(src("src/app/api/team/plan/route.ts"), /\.eq\("status", "posted"\)/);
  assert.match(src("src/app/api/bio/[slug]/route.ts"), /\.eq\("status", "posted"\)/);
  assert.match(src("src/app/api/worker/refresh-tokens/route.ts"), /\["posted", "failed"\]\.includes\(p\.status\)/);
});

test("a pending post that disappears (rejected or expired) is not announced as failed", () => {
  const { postStatusChanges } = loadTs("src/lib/postStatusChanges.ts");
  const m = (o) => new Map(Object.entries(o));
  const out = postStatusChanges(m({ a: "pending_approval" }), m({}), new Set());
  assert.deepEqual([...out.newlyFailed], []);
  assert.deepEqual([...out.vanished], ["a"]); // the page then announces only rows the database shows as posted
  assert.deepEqual([...postStatusChanges(m({ a: "pending_approval" }), m({ a: "scheduled" }), new Set()).newlyFailed], []);
});
