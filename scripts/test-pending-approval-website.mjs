// Run: node --test scripts/test-pending-approval-website.mjs
// Posts waiting for approval on the website: listed with a "needs approval" label and a link to
// the approval page, never shown or counted as scheduled, failed, posted or stuck.
// (Cancelling a pending post through DELETE /api/scheduled-posts/{id} is in test-pending-approval-writes.mjs.)
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { loadTs, root, callRoute, nextServer, teamAuthAs } from "./harness.mjs";
import { fakeSupabase } from "./fakeSupabase.mjs";
import { NOW, HOUR, iso, makeDb, T, U, A } from "./apiFixtures.mjs";

const src = (rel) => fs.readFileSync(path.join(root, rel), "utf8");

test("Scheduled page: a group with a pending row is waiting for approval", () => {
  const { computeGroupStatus, groupScheduledFor } = loadTs("src/lib/postGroupStatus.ts");
  const s = (statuses) => computeGroupStatus(statuses.map((status) => ({ status })));
  assert.equal(s(["scheduled", "pending_approval"]), "pending_approval");
  assert.equal(s(["failed", "pending_approval"]), "pending_approval");
  assert.equal(s(["failed", "failed"]), "failed");
  assert.equal(s(["failed", "scheduled"]), "partial_failure");
  assert.equal(s(["ig_processing", "scheduled"]), "posting");
  assert.equal(s(["scheduled"]), "scheduled");
  const page = src("src/app/scheduled/page.tsx");
  assert.match(page, /\.in\("status", \["scheduled", "pending_approval", "posting", "ig_processing", "failed"\]\)/);
  assert.match(page, /\/approve\/\$\{group\.groupId\}/);
  assert.match(page, /groupStatus: computeGroupStatus\(groupPosts\)/);
  // It is listed at the time of the post that waits, not of one that already failed.
  assert.equal(groupScheduledFor([{ status: "failed", scheduled_for: "a" }, { status: "pending_approval", scheduled_for: "b" }]), "b");
});

test("Calendar: lists pending groups, labels them and offers review", () => {
  const types = loadTs("src/app/calendar/types.ts");
  const g = types.groupPosts([{ id: "1", group_id: "g", status: "scheduled", scheduled_for: iso(NOW) }, { id: "2", group_id: "g", status: "pending_approval", scheduled_for: iso(NOW) }]);
  assert.equal(g[0].status, "pending_approval");
  assert.equal(types.groupPosts([{ id: "3", group_id: null, status: "failed", scheduled_for: iso(NOW) }])[0].status, "failed");
  assert.equal(types.STATUS_META.pending_approval.label, "Needs approval");
  assert.match(src("src/app/calendar/page.tsx"), /\.in\("status", \["scheduled", "pending_approval", "posting", "ig_processing", "posted", "failed"\]\)/);
  const popover = src("src/app/calendar/components/PostPopover.tsx");
  assert.match(popover, /group\.status === "pending_approval"/);
  assert.match(popover, /\/approve\/\$\{group\.groupId\}/);
  // Pending groups can't be dragged to a new time (reschedule moves only scheduled rows anyway).
  for (const f of ["DayCell", "TimeSlot"]) assert.match(src(`src/app/calendar/components/${f}.tsx`), /const canDrag = group\.status === "scheduled";/);
});

test("Scheduled and Calendar show a retried post with the status the server gave it", async () => {
  const { retryPosts } = loadTs("src/lib/postActions.ts", {
    fetch: async (url) => Response.json({ ok: true, ...(url.includes("/a/") ? { status: "pending_approval" } : url.includes("/b/") ? { rechecking: true } : {}) }),
  });
  const { done, statusOf } = await retryPosts(async () => "token", ["a", "b", "c"]);
  assert.deepEqual([...done].map((id) => [id, statusOf(id)]), [["a", "pending_approval"], ["b", "ig_processing"], ["c", "scheduled"]]);
  assert.match(src("src/app/scheduled/page.tsx"), /status: statusOf\(p\.id\)/);
  assert.match(src("src/app/calendar/components/PostPopover.tsx"), /onRetried\(done, statusOf\)/);
});

test("Dashboard counts posts waiting for approval and links to them", () => {
  const page = src("src/app/dashboard/page.tsx");
  assert.match(page, /\.eq\("status", "pending_approval"\)/);
  assert.match(page, /waiting for approval/);
});

test("queue slots taken by posts waiting for approval are not offered again", () => {
  assert.match(src("src/app/api/queue/next-slot/route.ts"), /\.in\("status", \["scheduled", "pending_approval"\]\)/);
});

test("stuck-posts alert: posts waiting for approval are never counted as stuck", async () => {
  const overdue = (id, status) => ({ id, status, scheduled_for: iso(NOW - 5 * HOUR), upload_id: null });
  const run = async (rows) => {
    const db = fakeSupabase({ scheduled_posts: rows, uploads: [], system_alerts: [{ key: "stuck_posts", last_sent_at: iso(NOW - 48 * HOUR) }] }, { now: NOW });
    const route = loadTs("src/app/api/health/stuck-posts/route.ts", { now: NOW,
      mocks: { "next/server": nextServer, "@/lib/supabaseAdmin": { supabaseAdmin: db.client }, "@/lib/email": { sendStuckPostsAlertEmail: async () => true } } });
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

// ── Final fix wave: who may approve, cancelling, counts and sections ──

test("only the person who connected the accounts is offered Review and approve", () => {
  const g = loadTs("src/lib/postGroupStatus.ts");
  // Judged by the post's account, not by who made the post.
  const posts = [{ status: "pending_approval", platform_account_id: "a-mine", user_id: "mate" }, { status: "scheduled", platform_account_id: "a-mate", user_id: "me" }];
  assert.equal(g.canApproveGroup(posts, ["a-mine"]), true);
  assert.equal(g.canApproveGroup(posts, ["a-mate"]), false, "a teammate's scheduled row in the group does not make them the approver");
  assert.equal(g.canApproveGroup(posts, []), false);
  assert.equal(g.canApproveGroup(posts, null), false);
  assert.equal(g.canApproveGroup([{ status: "scheduled", platform_account_id: "a-mine" }], ["a-mine"]), false);
  assert.equal(g.canApproveGroup([{ status: "pending_approval", platform_account_id: null }], ["a-mine"]), false);
  const page = src("src/app/scheduled/page.tsx");
  assert.match(page, /\.select\("id, title, description, provider, scheduled_for, status, created_at, last_error, group_id, thumbnail_path, upload_id, platform_account_id"\)/);
  assert.match(page, /canApproveGroup\(group\.posts, ownAccountIds\) && \(/);
  const cal = src("src/app/calendar/page.tsx");
  assert.match(cal, /\.select\("id, title, description, provider, scheduled_for, status, group_id, thumbnail_path, platform_account_id, last_error"\)/);
  assert.match(src("src/app/calendar/components/PostPopover.tsx"), /canApproveGroup\(group\.posts, ownAccountIds\) && \(/);
  // Neither page reads platform_accounts from the browser any more: the server says which are the user's own.
  for (const f of ["src/app/scheduled/page.tsx", "src/app/calendar/page.tsx"]) assert.doesNotMatch(src(f), /\.from\("platform_accounts"\)/, f);
});

test("GET /api/platform-accounts marks the signed-in user's own accounts, without exposing user_id", async () => {
  const db = makeDb();
  const route = loadTs("src/app/api/platform-accounts/route.ts", {
    mocks: { "next/server": nextServer, "@/lib/supabaseAdmin": { supabaseAdmin: db.client }, "@/lib/teamAuth": teamAuthAs({ userId: U.mate, teamId: T.team, role: "member" }), "@/lib/platformRevoke": {} },
  });
  const res = await callRoute(route.GET);
  assert.equal(res.status, 200);
  assert.equal(res.body.ok, true);
  const byId = new Map(res.body.data.map((a) => [a.id, a]));
  assert.ok(!byId.has(A.foreignBsky), "another team's account is never listed");
  assert.equal(byId.get(A.mateBsky).own, true);
  assert.equal(byId.get(A.bsky).own, false);
  for (const a of res.body.data) {
    assert.equal(typeof a.own, "boolean");
    assert.ok(!("user_id" in a), "user_id is never returned");
  }
});

test("the pages take the user's own account ids from that endpoint; anything else hides the approve button", () => {
  const { ownAccountIdsFrom } = loadTs("src/lib/postGroupStatus.ts");
  const body = { ok: true, data: [{ id: "a1", own: true }, { id: "a2", own: false }, { id: "a3" }, { id: "a4", own: true }] };
  assert.deepEqual([...ownAccountIdsFrom(body)], ["a1", "a4"]);
  assert.deepEqual([...ownAccountIdsFrom({ ok: true, data: [] })], []);
  for (const bad of [null, undefined, "x", { ok: false, error: "no" }, { ok: true }, { ok: true, data: "x" }]) assert.equal(ownAccountIdsFrom(bad), null);
  // null means unknown: nobody is offered the button.
  const { canApproveGroup } = loadTs("src/lib/postGroupStatus.ts");
  assert.equal(canApproveGroup([{ status: "pending_approval", platform_account_id: "a1" }], ownAccountIdsFrom({ ok: false })), false);
  assert.equal(canApproveGroup([{ status: "pending_approval", platform_account_id: "a1" }], ownAccountIdsFrom(body)), true);
});

test("cancelling a post that waits for approval says so", () => {
  const g = loadTs("src/lib/postGroupStatus.ts");
  assert.equal(g.cancelConfirmText(["pending_approval"]), "Delete this post that is waiting for approval?");
  assert.equal(g.cancelConfirmText(["pending_approval", "scheduled"]), "Delete these posts that are waiting for approval?");
  assert.equal(g.cancelConfirmText(["scheduled"]), "Cancel this scheduled post?");
  assert.equal(g.cancelConfirmText(["scheduled", "scheduled"]), "Cancel these scheduled posts?");
  assert.match(src("src/app/scheduled/page.tsx"), /removePosts\(group\.groupId, cancellablePosts, cancelConfirmText\(/);
  assert.match(src("src/app/calendar/components/PostPopover.tsx"), /confirm\(cancelConfirmText\(/);
});

test("the dashboard counts groups waiting for approval, as the Scheduled page does", () => {
  const page = src("src/app/dashboard/page.tsx");
  assert.match(page, /\.select\("id, group_id"\)\s*\.eq\("team_id", teamId\)\s*\.eq\("status", "pending_approval"\)/);
  assert.match(page, /setPendingCount\(countPostGroups\(pendingRes\.data\)\)/);
});

test("a pending group past its time is not listed under 'Earlier'; the Review filter holds failed posts and posts waiting for approval", () => {
  const g = loadTs("src/lib/postGroupStatus.ts");
  const now = Date.parse("2026-12-10T12:00:00Z");
  assert.equal(g.overdueWaiting("pending_approval", "2026-12-10T11:00:00Z", now), true);
  assert.equal(g.overdueWaiting("pending_approval", "2026-12-10T13:00:00Z", now), false);
  assert.equal(g.overdueWaiting("scheduled", "2026-12-10T11:00:00Z", now), false);
  assert.equal(g.WAITING_SECTION_LABEL, "Waiting for approval");
  const page = src("src/app/scheduled/page.tsx");
  assert.match(page, /const review = groups\.filter\(\(group\) => group\.posts\.some\(\(post\) =>\s*post\.status === "failed" \|\| post\.status === "pending_approval"/);
  assert.match(page, /overdueWaiting\(group\.groupStatus, group\.scheduled_for, Date\.now\(\)\) \? WAITING_SECTION_LABEL : getScheduledGroupLabel\(group\.scheduled_for\)/);
});
