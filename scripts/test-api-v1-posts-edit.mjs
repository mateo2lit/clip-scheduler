// Run: node --test scripts/test-api-v1-posts-edit.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { makeDb, loadService, emailMock, testActor, plain, T, U, A, UP, NOW, HOUR, iso, id, ENV } from "./apiFixtures.mjs";

const P = id(1700), G = id(1701);
const row = (over = {}) => ({ id: P, group_id: G, team_id: T.team, user_id: U.me, upload_id: UP.ready, provider: "instagram", platform_account_id: A.ig,
  status: "scheduled", title: "", description: "old", privacy_status: "private", scheduled_for: iso(NOW + HOUR), needs_choices: [], source: "api",
  pending_since: null, approved_at: iso(NOW - HOUR), approved_by: U.me, created_at: iso(NOW - 2 * HOUR), ...over });
const svc = (db, emails = emailMock(), env = ENV) => loadService("src/lib/services/posts.ts", db, { emails, env });
// Every platform except Bluesky on "approval" (none off), so YouTube and LinkedIn rows can be edited.
const PREVIEW = { ...ENV, API_PREVIEW_TEAM_IDS: T.team };
const code = (c) => (e) => e.code === c;

test("a caption edit on a scheduled row puts it back to pending approval and emails", async () => {
  const db = makeDb({ scheduled_posts: [row()] }); const emails = emailMock();
  const out = plain(await svc(db, emails).updatePost(testActor(), P, { caption: "new" }));
  const r = db.tables.scheduled_posts[0];
  assert.deepEqual([out.status, r.description, r.status, r.pending_since, r.approved_at, r.approved_by], ["pending_approval", "new", "pending_approval", iso(NOW), null, null]);
  assert.deepEqual(emails.sent.map((m) => m.name), ["sendApprovalNeededEmail"]);
  assert.equal(db.tables.api_audit_log.at(-1).action, "post_updated");
});

test("an auto-eligible scheduled row stays scheduled after a caption edit (Bluesky, Auto key)", async () => {
  const bsky = row({ provider: "bluesky", platform_account_id: A.bsky });
  const db = makeDb({ scheduled_posts: [bsky] }); const emails = emailMock();
  const out = plain(await svc(db, emails).updatePost(testActor({ mode: "auto" }), P, { caption: "new" }));
  assert.deepEqual([out.status, db.tables.scheduled_posts[0].description, db.tables.scheduled_posts[0].approved_at], ["scheduled", "new", iso(NOW - HOUR)]);
  assert.equal(emails.sent.length, 0);
  // the same edit with a Prepare key, or with Bluesky switched to approval, goes back to pending
  const db2 = makeDb({ scheduled_posts: [bsky] });
  assert.equal(plain(await svc(db2).updatePost(testActor(), P, { caption: "new" })).status, "pending_approval");
  const db3 = makeDb({ scheduled_posts: [bsky] });
  const env3 = { ...ENV, API_PUBLISH_MODE: "bluesky=approval" };
  assert.equal(plain(await svc(db3, emailMock(), env3).updatePost(testActor({ mode: "auto" }), P, { caption: "new" })).status, "pending_approval");
});

test("editing a pending row restarts its pending_since (expiry clock and approval revision)", async () => {
  const db = makeDb({ scheduled_posts: [row({ status: "pending_approval", pending_since: iso(NOW - 3 * 24 * HOUR) })] });
  await svc(db).updatePost(testActor(), P, { title: "T" });
  assert.deepEqual([db.tables.scheduled_posts[0].status, db.tables.scheduled_posts[0].pending_since], ["pending_approval", iso(NOW)]);
});

test("a time-only change stays scheduled, re-checks caps and the past rule", async () => {
  const db = makeDb({ scheduled_posts: [row()] });
  await svc(db).updatePost(testActor(), P, { scheduled_for: "2026-12-11T09:00:00+01:00" });
  assert.deepEqual([db.tables.scheduled_posts[0].status, db.tables.scheduled_posts[0].scheduled_for], ["scheduled", "2026-12-11T08:00:00.000Z"]);
  await assert.rejects(svc(db).updatePost(testActor(), P, { scheduled_for: iso(NOW - HOUR) }), (e) => e.code === "validation_failed");
  const busyAt = NOW + 30 * HOUR;
  const full = Array.from({ length: 50 }, (_, n) => row({ id: id(1800 + n), group_id: id(1900), scheduled_for: iso(busyAt - (n + 1) * 60_000) }));
  const capped = makeDb({ scheduled_posts: [row(), ...full] });
  await assert.rejects(svc(capped).updatePost(testActor(), P, { scheduled_for: iso(busyAt) }), (e) => e.code === "cap_reached");
  assert.equal(capped.tables.scheduled_posts[0].scheduled_for, iso(NOW + HOUR));
  // A time change on a pending row keeps its status and its pending_since.
  const pending = makeDb({ scheduled_posts: [row({ status: "pending_approval", pending_since: iso(NOW - HOUR) })] });
  await svc(pending).updatePost(testActor(), P, { scheduled_for: iso(NOW + 2 * HOUR) });
  assert.deepEqual([pending.tables.scheduled_posts[0].status, pending.tables.scheduled_posts[0].pending_since], ["pending_approval", iso(NOW - HOUR)]);
});

test("posting, posted and failed rows can't be edited or cancelled", async () => {
  for (const status of ["posting", "posted", "failed", "ig_processing"]) {
    await assert.rejects(svc(makeDb({ scheduled_posts: [row({ status })] })).updatePost(testActor(), P, { caption: "x" }), (e) => e.code === "post_not_editable");
    await assert.rejects(svc(makeDb({ scheduled_posts: [row({ status })] })).cancelPost(testActor(), P), (e) => e.code === "post_not_editable");
  }
});

test("cancel deletes a pending or scheduled row and logs it", async () => {
  const db = makeDb({ scheduled_posts: [row({ status: "pending_approval" })] });
  assert.deepEqual(plain(await svc(db).cancelPost(testActor(), P)), { id: P, deleted: true });
  assert.equal(db.tables.scheduled_posts.length, 0);
  assert.equal(db.tables.api_audit_log.at(-1).action, "post_cancelled");
  // The upload stays (the nightly cleanup handles it).
  assert.ok(db.tables.uploads.some((u) => u.id === UP.ready));
});

test("retry: failed only, back to scheduled without approval; not when the file is gone or the platform is off", async () => {
  const db = makeDb({ scheduled_posts: [row({ status: "failed", last_error: "boom" })] });
  const out = plain(await svc(db).retryPost(testActor(), P));
  assert.deepEqual([out.status, db.tables.scheduled_posts[0].last_error], ["scheduled", null]);
  assert.equal(db.tables.api_audit_log.at(-1).action, "post_retried");
  await assert.rejects(svc(makeDb({ scheduled_posts: [row()] })).retryPost(testActor(), P), (e) => e.code === "post_not_retryable");
  await assert.rejects(svc(makeDb({ scheduled_posts: [row({ status: "failed", upload_id: UP.deleted })] })).retryPost(testActor(), P), (e) => e.code === "upload_deleted");
  const yt = row({ status: "failed", provider: "youtube", platform_account_id: A.yt });
  await assert.rejects(svc(makeDb({ scheduled_posts: [yt] })).retryPost(testActor(), P), (e) => e.code === "platform_disabled");
});

test("read keys can't change anything; others' rows don't exist", async () => {
  const db = makeDb({ scheduled_posts: [row(), row({ id: id(1702), platform_account_id: A.mateBsky, user_id: U.mate })] });
  for (const call of [(s) => s.updatePost(testActor({ mode: "read" }), P, { caption: "x" }), (s) => s.cancelPost(testActor({ mode: "read" }), P), (s) => s.retryPost(testActor({ mode: "read" }), P)]) {
    await assert.rejects(call(svc(db)), (e) => e.code === "forbidden_mode");
  }
  await assert.rejects(svc(db).updatePost(testActor(), id(1702), { caption: "x" }), (e) => e.code === "post_not_found");
  for (const call of [(s) => s.cancelPost(testActor(), id(1702)), (s) => s.retryPost(testActor(), id(1702)), (s) => s.updatePost(testActor(), "not-a-uuid", { caption: "x" })]) {
    await assert.rejects(call(svc(db)), code("post_not_found"));
  }
  assert.equal(db.tables.scheduled_posts.length, 2);
});

test("an X caption edit over 280 characters is refused", async () => {
  const db = makeDb({ scheduled_posts: [row({ provider: "x", platform_account_id: A.x1 })] });
  await assert.rejects(svc(db).updatePost(testActor(), P, { caption: "a".repeat(281) }), (e) => e.code === "caption_too_long");
});

test("description is another name for caption; two different texts are refused", async () => {
  const db = makeDb({ scheduled_posts: [row()] });
  await svc(db).updatePost(testActor(), P, { description: "via description" });
  assert.equal(db.tables.scheduled_posts[0].description, "via description");
  const { UpdatePostBody } = loadService("src/lib/apiV1/schemas.ts", makeDb());
  const bad = UpdatePostBody.safeParse({ caption: "a", description: "b" });
  assert.equal(bad.success, false);
  assert.deepEqual(bad.error.issues.map((i) => i.path.join(".")), ["description"]);
  assert.equal(UpdatePostBody.safeParse({ caption: "a", description: "a" }).success, true);
  assert.equal(UpdatePostBody.safeParse({}).success, false);
  assert.equal(UpdatePostBody.safeParse({ status: "scheduled" }).success, false);
});

test("a PATCH that changes nothing is a no-op success", async () => {
  const db = makeDb({ scheduled_posts: [row()] }); const emails = emailMock();
  const out = plain(await svc(db, emails).updatePost(testActor(), P, { caption: "old", title: "", scheduled_for: iso(NOW + HOUR) }));
  assert.deepEqual([out.status, out.caption], ["scheduled", "old"]);
  assert.equal(db.calls.filter((q) => q.table === "scheduled_posts" && q.op === "update").length, 0);
  assert.equal(db.tables.api_audit_log.length, 0);
  assert.equal(emails.sent.length, 0);
});

test("LinkedIn text follows create's mapping; a YouTube title can't be emptied", async () => {
  const li = row({ provider: "linkedin", platform_account_id: A.li, title: "Hello", description: "" });
  const db = makeDb({ scheduled_posts: [li] });
  const out = plain(await svc(db, emailMock(), PREVIEW).updatePost(testActor(), P, { caption: "New text" }));
  assert.deepEqual([db.tables.scheduled_posts[0].title, db.tables.scheduled_posts[0].description], ["New text", ""]);
  assert.deepEqual([out.title, out.caption, out.published_text.caption], [null, "New text", "New text"]);
  const db2 = makeDb({ scheduled_posts: [li] });
  await svc(db2, emailMock(), PREVIEW).updatePost(testActor(), P, { title: "Big news" });
  assert.deepEqual([db2.tables.scheduled_posts[0].title, db2.tables.scheduled_posts[0].description], ["Big news", "Hello"]);
  await assert.rejects(svc(makeDb({ scheduled_posts: [li] }), emailMock(), PREVIEW).updatePost(testActor(), P, { caption: "" }),
    (e) => e.code === "validation_failed" && e.details.issues[0].path === "caption");

  const yt = row({ provider: "youtube", platform_account_id: A.yt, title: "My video", description: "d", needs_choices: [] });
  await assert.rejects(svc(makeDb({ scheduled_posts: [yt] }), emailMock(), PREVIEW).updatePost(testActor(), P, { title: " " }),
    (e) => e.code === "validation_failed" && e.details.issues[0].path === "title");
  await assert.rejects(svc(makeDb({ scheduled_posts: [yt] }), emailMock(), PREVIEW).updatePost(testActor(), P, { caption: "a <b>" }),
    (e) => e.code === "validation_failed" && e.details.issues[0].path === "caption");
  const ok = makeDb({ scheduled_posts: [yt] });
  await svc(ok, emailMock(), PREVIEW).updatePost(testActor(), P, { caption: "new description" });
  assert.deepEqual([ok.tables.scheduled_posts[0].title, ok.tables.scheduled_posts[0].description], ["My video", "new description"]);
  // With YouTube off for the team, its posts can't be edited through the API (cancel still works).
  await assert.rejects(svc(makeDb({ scheduled_posts: [yt] })).updatePost(testActor(), P, { caption: "x" }), code("platform_disabled"));
  assert.deepEqual(plain(await svc(makeDb({ scheduled_posts: [yt] })).cancelPost(testActor(), P)), { id: P, deleted: true });
});

test("a website text override that would hide the edit is refused", async () => {
  const web = row({ provider: "bluesky", platform_account_id: A.bsky, source: "web", bluesky_settings: { description_override: "Set on the website" } });
  const db = makeDb({ scheduled_posts: [web] });
  await assert.rejects(svc(db).updatePost(testActor(), P, { caption: "new" }), (e) => e.code === "validation_failed" && e.details.issues[0].path === "caption");
  assert.equal(db.tables.scheduled_posts[0].description, "old");
  // The time can still change.
  await svc(db).updatePost(testActor(), P, { scheduled_for: iso(NOW + 2 * HOUR) });
  assert.equal(db.tables.scheduled_posts[0].scheduled_for, iso(NOW + 2 * HOUR));
});

test("drafts: read-only for PATCH, but they can be cancelled", async () => {
  const db = makeDb({ scheduled_posts: [row({ status: "draft", source: "web" })] });
  await assert.rejects(svc(db).updatePost(testActor(), P, { caption: "x" }), (e) => e.code === "post_not_editable" && /draft/.test(e.message));
  assert.deepEqual(plain(await svc(db).cancelPost(testActor(), P)), { id: P, deleted: true });
});

test("going back to pending: emailed again even if emailed minutes ago; a row without a group becomes its own group", async () => {
  const db = makeDb({ scheduled_posts: [row({ group_id: null, approval_email_sent_at: iso(NOW - 5 * 60_000) })] }); const emails = emailMock();
  const out = plain(await svc(db, emails).updatePost(testActor(), P, { caption: "new" }));
  assert.deepEqual([db.tables.scheduled_posts[0].group_id, out.approval_url], [P, `https://clipdash.test/approve/${P}`]);
  assert.deepEqual(emails.sent.map((m) => m.name), ["sendApprovalNeededEmail"]);
});

/** Simulates a worker claim (or an approval) landing between the read and the conditional write. */
function changeBeforeWrite(db, status) {
  const from = db.client.from;
  db.client.from = (table) => {
    const q = from(table);
    if (table !== "scheduled_posts") return q;
    return new Proxy(q, { get(target, prop) {
      if (prop === "update" || prop === "delete") for (const r of db.tables.scheduled_posts) r.status = status;
      return target[prop];
    } });
  };
}

test("a concurrent claim is reported as a conflict, never as success", async () => {
  const db = makeDb({ scheduled_posts: [row()] });
  changeBeforeWrite(db, "posting");
  await assert.rejects(svc(db).updatePost(testActor(), P, { caption: "new" }), (e) => e.code === "post_not_editable" && e.details.status === "posting");
  assert.equal(db.tables.scheduled_posts[0].description, "old");
  const db2 = makeDb({ scheduled_posts: [row()] });
  changeBeforeWrite(db2, "posting");
  await assert.rejects(svc(db2).cancelPost(testActor(), P), (e) => e.code === "post_not_editable" && e.details.status === "posting");
  assert.equal(db2.tables.scheduled_posts.length, 1);
  const db3 = makeDb({ scheduled_posts: [row({ status: "failed", last_error: "boom" })] });
  changeBeforeWrite(db3, "posting");
  await assert.rejects(svc(db3).retryPost(testActor(), P), (e) => e.code === "post_not_retryable" && e.details.status === "posting");
  // Approved in between (pending -> scheduled): the edit is decided again on the new status.
  const db4 = makeDb({ scheduled_posts: [row({ status: "pending_approval", pending_since: iso(NOW - HOUR) })] });
  let flipped = false;
  const from = db4.client.from;
  db4.client.from = (table) => {
    const q = from(table);
    if (table !== "scheduled_posts" || flipped) return q;
    return new Proxy(q, { get(target, prop) { if (prop === "update") { flipped = true; db4.tables.scheduled_posts[0].status = "scheduled"; } return target[prop]; } });
  };
  const out = plain(await svc(db4).updatePost(testActor(), P, { caption: "new" }));
  assert.deepEqual([out.status, db4.tables.scheduled_posts[0].description, db4.tables.scheduled_posts[0].approved_at], ["pending_approval", "new", null]);
});

test("retry re-checks the account cap and the project YouTube guard", async () => {
  const busy = Array.from({ length: 50 }, (_, n) => row({ id: id(1800 + n), group_id: id(1900), scheduled_for: iso(NOW - (n + 1) * 60_000) }));
  await assert.rejects(svc(makeDb({ scheduled_posts: [row({ status: "failed" }), ...busy] })).retryPost(testActor(), P), code("cap_reached"));
  const ytRows = Array.from({ length: 80 }, (_, n) => ({ id: id(2000 + n), team_id: T.otherTeam, provider: "youtube", source: "api", status: "posted",
    platform_account_id: id(3000 + n), scheduled_for: iso(NOW - HOUR), created_at: iso(NOW - HOUR) }));
  const yt = row({ status: "failed", provider: "youtube", platform_account_id: A.yt, title: "V" });
  await assert.rejects(svc(makeDb({ scheduled_posts: [yt, ...ytRows] }), emailMock(), PREVIEW).retryPost(testActor(), P),
    (e) => e.code === "cap_reached" && e.details.scope === "project_youtube");
});
