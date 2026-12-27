// Run: node --test scripts/test-api-v1-posts-edit.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { makeDb, loadService, emailMock, testActor, plain, COLUMNS, T, U, A, UP, NOW, HOUR, iso, id, ENV } from "./apiFixtures.mjs";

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
  // Still scheduled, but no person has seen the new text, so it no longer counts as approved.
  assert.deepEqual([out.status, db.tables.scheduled_posts[0].description, db.tables.scheduled_posts[0].approved_at, db.tables.scheduled_posts[0].approved_by],
    ["scheduled", "new", null, null]);
  assert.equal(emails.sent.length, 0);
  // the same edit with a Prepare key, or with Bluesky switched to approval, goes back to pending
  const db2 = makeDb({ scheduled_posts: [bsky] });
  assert.equal(plain(await svc(db2).updatePost(testActor(), P, { caption: "new" })).status, "pending_approval");
  const db3 = makeDb({ scheduled_posts: [bsky] });
  const env3 = { ...ENV, API_PUBLISH_MODE: "bluesky=approval" };
  assert.equal(plain(await svc(db3, emailMock(), env3).updatePost(testActor({ mode: "auto" }), P, { caption: "new" })).status, "pending_approval");
});

test("a website post whose text a key changes always goes back to approval, even for an Auto key on Bluesky", async () => {
  const web = row({ provider: "bluesky", platform_account_id: A.bsky, source: "web", approved_at: null, approved_by: null });
  const db = makeDb({ scheduled_posts: [web] }); const emails = emailMock();
  const out = plain(await svc(db, emails).updatePost(testActor({ mode: "auto" }), P, { caption: "new" }));
  const r = db.tables.scheduled_posts[0];
  assert.deepEqual([out.status, r.status, r.description, r.pending_since], ["pending_approval", "pending_approval", "new", iso(NOW)]);
  assert.deepEqual(emails.sent.map((m) => m.name), ["sendApprovalNeededEmail"]);
  // A legacy row with no source is a website row too.
  const legacy = makeDb({ scheduled_posts: [{ ...web, source: null }] });
  assert.equal(plain(await svc(legacy).updatePost(testActor({ mode: "auto" }), P, { caption: "new" })).status, "pending_approval");
  // A later time alone keeps its rule: the row stays scheduled.
  const timed = makeDb({ scheduled_posts: [web] });
  assert.equal(plain(await svc(timed).updatePost(testActor({ mode: "auto" }), P, { scheduled_for: iso(NOW + 2 * HOUR) })).status, "scheduled");
});

test("a title-only edit through an Auto key on a website Facebook, YouTube or LinkedIn row goes back to approval", async () => {
  const env = { ...PREVIEW, API_PUBLISH_MODE_PREVIEW: "youtube=auto,linkedin=auto,facebook=auto" };
  const rows = [
    row({ provider: "facebook", platform_account_id: A.fb, title: "Hello", description: "Body" }),
    row({ provider: "youtube", platform_account_id: A.yt, title: "My video", description: "d", privacy_status: "public", youtube_settings: { made_for_kids: false } }),
    row({ provider: "linkedin", platform_account_id: A.li, title: "Hello", description: "Body" }),
  ];
  for (const base of rows) {
    const web = { ...base, source: "web", approved_at: null, approved_by: null };
    const db = makeDb({ scheduled_posts: [web] }); const emails = emailMock();
    const out = plain(await svc(db, emails, env).updatePost(testActor({ mode: "auto" }), P, { title: "New title" }));
    const r = db.tables.scheduled_posts[0];
    assert.deepEqual([out.status, r.status, r.title, r.pending_since], ["pending_approval", "pending_approval", "New title", iso(NOW)], base.provider);
    assert.deepEqual(emails.sent.map((m) => m.name), ["sendApprovalNeededEmail"], base.provider);
    // Control: on Facebook (which can be auto) the same edit on an API-created row stays scheduled, so
    // the website rule is what decided. YouTube and LinkedIn can't be auto: a person sees every change.
    const api = makeDb({ scheduled_posts: [base] });
    assert.equal(plain(await svc(api, emailMock(), env).updatePost(testActor({ mode: "auto" }), P, { title: "New title" })).status, base.provider === "facebook" ? "scheduled" : "pending_approval", base.provider);
  }
});

test("schedule and caption edited together on a website row go back to approval", async () => {
  const web = row({ provider: "bluesky", platform_account_id: A.bsky, source: "web", approved_at: null, approved_by: null });
  const db = makeDb({ scheduled_posts: [web] }); const emails = emailMock();
  const out = plain(await svc(db, emails).updatePost(testActor({ mode: "auto" }), P, { caption: "new", scheduled_for: iso(NOW + 2 * HOUR) }));
  const r = db.tables.scheduled_posts[0];
  assert.deepEqual([out.status, r.status, r.description, r.scheduled_for, r.pending_since],
    ["pending_approval", "pending_approval", "new", iso(NOW + 2 * HOUR), iso(NOW)]);
  assert.deepEqual(emails.sent.map((m) => m.name), ["sendApprovalNeededEmail"]);
});

test("an earlier time always needs a person again for a post they approved or made on the website, whatever the key's mode", async () => {
  const at = NOW + 5 * HOUR;
  const bases = { approved: row({ scheduled_for: iso(at) }), website: row({ scheduled_for: iso(at), source: "web", approved_at: null, approved_by: null, group_id: null }),
    legacy: row({ scheduled_for: iso(at), source: undefined, approved_at: undefined, approved_by: undefined }),
    // On the platform that publishes by itself too, also when the text changes with the time.
    bluesky: row({ scheduled_for: iso(at), provider: "bluesky", platform_account_id: A.bsky }) };
  for (const [name, base] of Object.entries(bases)) for (const mode of ["auto", "prepare"]) for (const more of [{}, { caption: "new" }]) {
    const db = makeDb({ scheduled_posts: [base] }); const emails = emailMock();
    const out = plain(await svc(db, emails).updatePost(testActor({ mode }), P, { scheduled_for: iso(at - 60_000), ...more }));
    const r = db.tables.scheduled_posts[0];
    assert.deepEqual([out.status, r.status, r.approved_at, r.approved_by, r.pending_since, r.scheduled_for], ["pending_approval", "pending_approval", null, null, iso(NOW), iso(at - 60_000)], `${name} ${mode}`);
    assert.deepEqual(emails.sent.map((m) => m.name), ["sendApprovalNeededEmail"], name);
  }
  // Nobody approved this one, so it may move either way, as it could be made at any time.
  const own = makeDb({ scheduled_posts: [{ ...bases.bluesky, approved_at: null, approved_by: null }] });
  assert.equal(plain(await svc(own).updatePost(testActor({ mode: "auto" }), P, { scheduled_for: iso(at - 60_000) })).status, "scheduled");
});

test("later and then earlier again: measured against the time the post has now, also when two changes cross", async () => {
  const at = NOW + 5 * HOUR;
  const auto = testActor({ mode: "auto" });
  const db = makeDb({ scheduled_posts: [row({ scheduled_for: iso(at) })] });
  assert.equal(plain(await svc(db).updatePost(auto, P, { scheduled_for: iso(at + 3 * HOUR) })).status, "scheduled");
  assert.ok(db.tables.scheduled_posts[0].approved_at);
  // Still later than the time the person approved, but earlier than now set.
  assert.equal(plain(await svc(db).updatePost(auto, P, { scheduled_for: iso(at + HOUR) })).status, "pending_approval");

  // The person moves it later between this edit's read and its write: 6 h is then earlier, not later.
  const race = makeDb({ scheduled_posts: [row({ scheduled_for: iso(at) })] });
  const from = race.client.from; let moved = false;
  race.client.from = (table) => {
    const q = from(table);
    if (table !== "scheduled_posts") return q;
    return new Proxy(q, { get: (t, p) => (p !== "update" ? (typeof t[p] === "function" ? t[p].bind(t) : t[p]) : (...a) => {
      if (!moved) { moved = true; race.tables.scheduled_posts[0].scheduled_for = iso(at + 10 * HOUR); }
      return t.update(...a);
    }) });
  };
  assert.equal(plain(await svc(race).updatePost(auto, P, { scheduled_for: iso(at + HOUR) })).status, "pending_approval");
  assert.ok(moved);
});

test("editing a pending row restarts its pending_since (expiry clock and approval revision)", async () => {
  const db = makeDb({ scheduled_posts: [row({ status: "pending_approval", pending_since: iso(NOW - 3 * 24 * HOUR) })] });
  await svc(db).updatePost(testActor(), P, { title: "T" });
  assert.deepEqual([db.tables.scheduled_posts[0].status, db.tables.scheduled_posts[0].pending_since], ["pending_approval", iso(NOW)]);
});

test("with an Auto key a later time stays scheduled; caps and the past rule are re-checked", async () => {
  const db = makeDb({ scheduled_posts: [row()] });
  await svc(db).updatePost(testActor({ mode: "auto" }), P, { scheduled_for: "2026-12-11T09:00:00+01:00" });
  assert.deepEqual([db.tables.scheduled_posts[0].status, db.tables.scheduled_posts[0].scheduled_for], ["scheduled", "2026-12-11T08:00:00.000Z"]);
  await assert.rejects(svc(db).updatePost(testActor(), P, { scheduled_for: iso(NOW - HOUR) }), (e) => e.code === "validation_failed");
  const busyAt = NOW + 30 * HOUR;
  const full = Array.from({ length: 50 }, (_, n) => row({ id: id(1800 + n), group_id: id(1900), scheduled_for: iso(busyAt - (n + 1) * 60_000) }));
  const capped = makeDb({ scheduled_posts: [row(), ...full] });
  await assert.rejects(svc(capped).updatePost(testActor(), P, { scheduled_for: iso(busyAt) }), (e) => e.code === "cap_reached");
  assert.equal(capped.tables.scheduled_posts[0].scheduled_for, iso(NOW + HOUR));
  // A time change on a pending row keeps its status but restarts pending_since, so an approval page
  // opened before the change can't write its old time back.
  const pending = makeDb({ scheduled_posts: [row({ status: "pending_approval", pending_since: iso(NOW - HOUR) })] });
  await svc(pending).updatePost(testActor(), P, { scheduled_for: iso(NOW + 2 * HOUR) });
  assert.deepEqual([pending.tables.scheduled_posts[0].status, pending.tables.scheduled_posts[0].pending_since], ["pending_approval", iso(NOW)]);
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

test("retry with an Auto key: failed only, back to scheduled without approval; not when the file is gone or the platform is off", async () => {
  const db = makeDb({ scheduled_posts: [row({ status: "failed", last_error: "boom", scheduled_for: iso(NOW - 30 * HOUR) })] });
  const out = plain(await svc(db).retryPost(testActor({ mode: "auto" }), P));
  // It goes out now, so it is counted (caps) at now; the key's posts-per-day allowance is spent.
  assert.deepEqual([out.status, out.approval_required, db.tables.scheduled_posts[0].last_error, db.tables.scheduled_posts[0].scheduled_for], ["scheduled", false, null, iso(NOW)]);
  assert.deepEqual(db.tables.api_rate_counters.filter((c) => c.bucket === "posts").map((c) => c.count), [1]);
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

test("drafts: read-only for PATCH, but an Auto key can cancel them", async () => {
  const db = makeDb({ scheduled_posts: [row({ status: "draft", source: "web" })] });
  await assert.rejects(svc(db).updatePost(testActor(), P, { caption: "x" }), (e) => e.code === "post_not_editable" && /draft/.test(e.message));
  assert.deepEqual(plain(await svc(db).cancelPost(testActor({ mode: "auto" }), P)), { id: P, deleted: true });
});

// ---- A prepare key: nothing it does publishes at a time, or in a state, no person approved ----

const website = { source: "web", approved_at: null, approved_by: null };

test("a Prepare key moving a scheduled post to another time sends it back to approval, whoever made or approved it", async () => {
  const bsky = { provider: "bluesky", platform_account_id: A.bsky };
  for (const over of [{}, website, { source: null, approved_at: null }, bsky, { ...bsky, ...website }]) {
    const db = makeDb({ scheduled_posts: [row(over)] }); const emails = emailMock();
    const out = plain(await svc(db, emails).updatePost(testActor(), P, { scheduled_for: iso(NOW + 2 * HOUR) }));
    const r = db.tables.scheduled_posts[0];
    assert.deepEqual([out.status, out.approval_url, r.status, r.scheduled_for, r.pending_since, r.approved_at, r.approved_by],
      ["pending_approval", `https://clipdash.test/approve/${G}`, "pending_approval", iso(NOW + 2 * HOUR), iso(NOW), null, null], JSON.stringify(over));
    assert.deepEqual(emails.sent.map((m) => m.name), ["sendApprovalNeededEmail"]);
  }
  // Sending the time it already has changes nothing.
  const same = makeDb({ scheduled_posts: [row()] }); const quiet = emailMock();
  assert.equal(plain(await svc(same, quiet).updatePost(testActor(), P, { scheduled_for: iso(NOW + HOUR) })).status, "scheduled");
  assert.deepEqual([same.tables.scheduled_posts[0].approved_at, quiet.sent.length], [iso(NOW - HOUR), 0]);
  assert.equal(same.calls.filter((q) => q.table === "scheduled_posts" && q.op === "update").length, 0);
});

test("a Prepare key retrying a failed post always sends it to approval, even one a person approved or made", async () => {
  for (const over of [{}, website, { approved_at: null, approved_by: null }, { provider: "bluesky", platform_account_id: A.bsky }]) {
    const db = makeDb({ scheduled_posts: [row({ status: "failed", last_error: "boom", scheduled_for: iso(NOW - 30 * HOUR), ...over })] }); const emails = emailMock();
    const out = plain(await svc(db, emails).retryPost(testActor(), P));
    const r = db.tables.scheduled_posts[0];
    assert.deepEqual([out.status, r.status, r.pending_since, r.approved_at, r.approved_by, r.last_error], ["pending_approval", "pending_approval", iso(NOW), null, null, null], JSON.stringify(over));
    assert.deepEqual(emails.sent.map((m) => m.name), ["sendApprovalNeededEmail"]);
  }
  // Held by the platform: approving it would upload it again, so it is refused and stays failed.
  const held = makeDb({ scheduled_posts: [row({ status: "failed", ig_container_id: "their-id", last_error: "Still processing at Instagram." })] });
  await assert.rejects(svc(held).retryPost(testActor(), P), (e) => e.code === "post_not_retryable" && e.details.reason === "may_be_live");
  assert.equal(held.tables.scheduled_posts[0].status, "failed");
});

test("a Prepare key can cancel only posts made through the API or MCP, never the person's own from the website", async () => {
  for (const source of ["api", "mcp"]) {
    for (const status of ["scheduled", "pending_approval"]) {
      const db = makeDb({ scheduled_posts: [row({ source, status })] });
      assert.deepEqual(plain(await svc(db).cancelPost(testActor(), P)), { id: P, deleted: true }, `${source} ${status}`);
    }
  }
  for (const source of ["web", null]) {
    for (const status of ["scheduled", "draft", "pending_approval"]) {
      const db = makeDb({ scheduled_posts: [row({ source, status })] });
      await assert.rejects(svc(db).cancelPost(testActor(), P),
        (e) => e.code === "post_not_editable" && e.status === 409 && e.details.reason === "made_on_website" && /Nothing was deleted/.test(e.message) && /on the website/.test(e.message));
      assert.equal(db.tables.scheduled_posts.length, 1, `${source} ${status}`);
      assert.equal(db.tables.api_audit_log.length, 0);
      // An Auto key keeps being able to.
      assert.equal((await svc(db).cancelPost(testActor({ mode: "auto" }), P)).deleted, true);
    }
  }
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

test("retry re-checks the account cap and YouTube's daily limits", async () => {
  const busy = Array.from({ length: 50 }, (_, n) => row({ id: id(1800 + n), group_id: id(1900), scheduled_for: iso(NOW - (n + 1) * 60_000) }));
  // Its old time is far from the busy hour, but it would go out now.
  await assert.rejects(svc(makeDb({ scheduled_posts: [row({ status: "failed", scheduled_for: iso(NOW - 40 * HOUR) }), ...busy] })).retryPost(testActor(), P), code("cap_reached"));
  // Two retries in a row count against each other: 49 + the first retry fill the cap.
  const P2 = id(1703);
  const twice = makeDb({ scheduled_posts: [
    row({ status: "failed", scheduled_for: iso(NOW - 40 * HOUR) }), row({ id: P2, status: "failed", scheduled_for: iso(NOW - 40 * HOUR) }), ...busy.slice(1),
  ] });
  assert.equal(plain(await svc(twice).retryPost(testActor({ mode: "auto" }), P)).status, "scheduled");
  await assert.rejects(svc(twice).retryPost(testActor(), P2), code("cap_reached"));
  assert.equal(twice.tables.scheduled_posts.find((r) => r.id === P2).status, "failed");
  const ytRows = Array.from({ length: 80 }, (_, n) => ({ id: id(2000 + n), team_id: T.otherTeam, provider: "youtube", source: "api", status: "posted",
    platform_account_id: id(3000 + n), scheduled_for: iso(NOW - HOUR), posted_at: iso(NOW - HOUR), created_at: iso(NOW - HOUR) }));
  const yt = row({ status: "failed", provider: "youtube", platform_account_id: A.yt, title: "V" });
  await assert.rejects(svc(makeDb({ scheduled_posts: [yt, ...ytRows] }), emailMock(), PREVIEW).retryPost(testActor(), P),
    (e) => e.code === "cap_reached" && e.details.scope === "project_youtube");
});

test("moving a YouTube post to a day that is full is refused; not a website post", async () => {
  const full = Array.from({ length: 5 }, (_, n) => ({ id: id(2000 + n), team_id: T.team, provider: "youtube", source: "api", status: "pending_approval",
    platform_account_id: id(3000 + n), scheduled_for: iso(NOW + 72 * HOUR), created_at: iso(NOW - HOUR) }));
  const yt = (over) => row({ provider: "youtube", platform_account_id: A.yt, title: "V", youtube_settings: { made_for_kids: false }, ...over });
  const move = (r) => svc(makeDb({ scheduled_posts: [r, ...full] }), emailMock(), PREVIEW).updatePost(testActor(), P, { scheduled_for: iso(NOW + 73 * HOUR) });
  await assert.rejects(move(yt({ status: "pending_approval" })), (e) => e.code === "cap_reached" && e.details.scope === "team_youtube");
  assert.equal(plain(await move(yt({ source: "web" }))).status, "pending_approval");
});

test("retry of a post no person approved: scheduled only if it could still skip approval now", async () => {
  // Published on its own (an Auto key, Bluesky on auto): source api, approved_at null.
  const auto = row({ provider: "bluesky", platform_account_id: A.bsky, status: "failed", last_error: "boom", approved_at: null, approved_by: null,
    scheduled_for: iso(NOW - 30 * HOUR), approval_email_sent_at: iso(NOW - 60_000) });
  const still = makeDb({ scheduled_posts: [auto] }); const quiet = emailMock();
  assert.equal(plain(await svc(still, quiet).retryPost(testActor({ mode: "auto" }), P)).status, "scheduled");
  assert.equal(quiet.sent.length, 0);

  // The operator switched Bluesky to approval since: back to approval, with the email.
  const switched = makeDb({ scheduled_posts: [auto] }); const emails = emailMock();
  const out = plain(await svc(switched, emails, { ...ENV, API_PUBLISH_MODE: "bluesky=approval" }).retryPost(testActor({ mode: "auto" }), P));
  const r = switched.tables.scheduled_posts[0];
  assert.deepEqual([out.status, out.approval_required, out.approval_url], ["pending_approval", true, `https://clipdash.test/approve/${G}`]);
  assert.deepEqual([r.status, r.pending_since, r.last_error, r.scheduled_for, r.needs_choices], ["pending_approval", iso(NOW), null, iso(NOW), []]);
  assert.deepEqual(emails.sent.map((m) => m.name), ["sendApprovalNeededEmail"]);
  assert.equal(switched.tables.api_audit_log.at(-1).action, "post_retried");

  // The key was downgraded to prepare: back to approval too.
  const downgraded = makeDb({ scheduled_posts: [auto] });
  assert.equal(plain(await svc(downgraded).retryPost(testActor(), P)).status, "pending_approval");

  // A person approved it (or it was made on the website): retried as before.
  const approved = makeDb({ scheduled_posts: [{ ...auto, approved_at: iso(NOW - 31 * HOUR), approved_by: U.me }] });
  assert.equal(plain(await svc(approved).retryPost(testActor({ mode: "auto" }), P)).status, "scheduled");
  const web = makeDb({ scheduled_posts: [{ ...auto, source: "web" }] });
  assert.equal(plain(await svc(web).retryPost(testActor({ mode: "auto" }), P)).status, "scheduled");

  // TikTok always needs its per-post choices again.
  const tt = makeDb({ scheduled_posts: [row({ provider: "tiktok", platform_account_id: A.tt, status: "failed", approved_at: null, approved_by: null })] });
  await svc(tt, emailMock(), PREVIEW).retryPost(testActor({ mode: "auto" }), P);
  assert.deepEqual([tt.tables.scheduled_posts[0].status, tt.tables.scheduled_posts[0].needs_choices], ["pending_approval", ["tiktok"]]);
});

test("back to pending after an edit: needs_choices recomputed as at creation", async () => {
  const tt = makeDb({ scheduled_posts: [row({ provider: "tiktok", platform_account_id: A.tt, tiktok_settings: { privacy_level: "SELF_ONLY" } })] });
  await svc(tt, emailMock(), PREVIEW).updatePost(testActor(), P, { caption: "new" });
  assert.deepEqual(tt.tables.scheduled_posts[0].needs_choices, ["tiktok"]);
  const ytRow = (settings) => row({ provider: "youtube", platform_account_id: A.yt, title: "V", privacy_status: "public", youtube_settings: settings });
  const yt = makeDb({ scheduled_posts: [ytRow({ made_for_kids: false })] });
  await svc(yt, emailMock(), PREVIEW).updatePost(testActor(), P, { caption: "new" });
  assert.deepEqual([yt.tables.scheduled_posts[0].status, yt.tables.scheduled_posts[0].needs_choices], ["pending_approval", []]);
  const ytMissing = makeDb({ scheduled_posts: [ytRow(null)] });
  await svc(ytMissing, emailMock(), PREVIEW).updatePost(testActor(), P, { caption: "new" });
  assert.deepEqual(ytMissing.tables.scheduled_posts[0].needs_choices, ["made_for_kids"]);
  const pin = makeDb({ scheduled_posts: [row({ provider: "pinterest", platform_account_id: A.pin, title: "P", pinterest_settings: { board_id: "123" } })] });
  await svc(pin, emailMock(), PREVIEW).updatePost(testActor(), P, { caption: "new" });
  assert.deepEqual(pin.tables.scheduled_posts[0].needs_choices, []);
});

/** Another PATCH changes the text between this one's read and its write (on every write when `always`). */
function textChangesBeforeWrite(db, text, always = false) {
  let done = false;
  const from = db.client.from;
  db.client.from = (table) => {
    const q = from(table);
    if (table !== "scheduled_posts") return q;
    return new Proxy(q, { get(target, prop) {
      if (prop === "update" && (always || !done)) { done = true; db.tables.scheduled_posts[0].description = always ? `${text} ${Math.random()}` : text; }
      return target[prop];
    } });
  };
}

test("two PATCHes: a later one never restores the text an earlier one replaced", async () => {
  const db = makeDb({ scheduled_posts: [row({ status: "pending_approval", pending_since: iso(NOW - HOUR) })] });
  textChangesBeforeWrite(db, "theirs");
  await svc(db).updatePost(testActor(), P, { title: "Mine" });
  assert.deepEqual([db.tables.scheduled_posts[0].title, db.tables.scheduled_posts[0].description], ["Mine", "theirs"]);
  // Still changing after the second look: a conflict that says to read again, not "can no longer be changed".
  const busy = makeDb({ scheduled_posts: [row({ status: "pending_approval", pending_since: iso(NOW - HOUR) })] });
  textChangesBeforeWrite(busy, "theirs", true);
  await assert.rejects(svc(busy).updatePost(testActor(), P, { title: "Mine" }),
    (e) => e.code === "post_not_editable" && /changed while you were editing/.test(e.message) && !/no longer/.test(e.message));
});

test("back to approval after an edit or a retry: the email goes to the person who connected the account, whoever made the row", async () => {
  // A teammate made these rows (on the website, or before an account moved) on the key user's Instagram account.
  const edited = makeDb({ scheduled_posts: [row({ user_id: U.mate, source: "web", approved_at: null, approved_by: null })] });
  const e1 = emailMock();
  assert.equal(plain(await svc(edited, e1).updatePost(testActor(), P, { caption: "new" })).status, "pending_approval");
  assert.deepEqual(e1.sent.map((m) => [m.name, m.args[0]]), [["sendApprovalNeededEmail", "owner@example.test"]]);

  const retried = makeDb({ scheduled_posts: [row({ user_id: U.mate, status: "failed", approved_at: null, approved_by: null, last_error: "x", scheduled_for: iso(NOW - HOUR) })] });
  const e2 = emailMock();
  assert.equal(plain(await svc(retried, e2).retryPost(testActor(), P)).status, "pending_approval");
  assert.deepEqual(e2.sent.map((m) => [m.name, m.args[0]]), [["sendApprovalNeededEmail", "owner@example.test"]]);
});

test("retry never sends a video twice: held by the platform it is checked on; maybe live it is refused", async () => {
  const held = { status: "failed", ig_container_id: "their-id", last_error: "Still processing at Instagram. Retry checks again and won't post twice." };
  // Approved by a person (or an Auto key that may still publish on its own): back to processing.
  const db = makeDb({ scheduled_posts: [row(held)] });
  const out = plain(await svc(db).retryPost(testActor({ mode: "auto" }), P));
  const r = db.tables.scheduled_posts[0];
  assert.deepEqual([out.status, r.status, r.ig_container_id, r.last_error, r.ig_container_created_at], ["processing", "ig_processing", "their-id", null, iso(NOW)]);
  assert.equal((db.tables.api_rate_counters ?? []).filter((c) => c.bucket === "posts").length, 0, "no new post, so none of the day's allowance");

  // Never approved and not allowed to skip approval now: approving it would upload it a second time.
  const refused = async (over, actor = testActor({ mode: "auto" })) => {
    const d = makeDb({ scheduled_posts: [row({ ...held, ...over })] });
    const before = JSON.stringify(d.tables.scheduled_posts);
    await assert.rejects(svc(d).retryPost(actor, P), (e) => e.code === "post_not_retryable" && e.details.reason === "may_be_live" && /could post it twice/.test(e.message) && /website/.test(e.message));
    assert.equal(JSON.stringify(d.tables.scheduled_posts), before, "nothing changed");
  };
  await refused({ approved_at: null, approved_by: null });
  // The platform may already have published it: only a person can look first.
  await refused({ provider: "facebook", platform_account_id: A.fb, ig_container_id: null, last_error: "This post may have been published, but ClipDash couldn't save that. Check the platform before retrying, or it may post twice." });
});

test("TikTok, YouTube, LinkedIn and Pinterest: an Auto key's new time or retry waits for a person again", async () => {
  const rows = {
    tiktok: { platform_account_id: A.tt, tiktok_settings: { privacy_level: "SELF_ONLY" } },
    youtube: { platform_account_id: A.yt, title: "V", privacy_status: "public", youtube_settings: { made_for_kids: false } },
    linkedin: { platform_account_id: A.li, title: "Hello" },
    pinterest: { platform_account_id: A.pin, title: "P", pinterest_settings: { board_id: "123" } },
  };
  const auto = testActor({ mode: "auto" });
  // Whatever the environment says, and whoever made the post.
  const env = { ...PREVIEW, API_PUBLISH_MODE_PREVIEW: Object.keys(rows).map((p) => `${p}=auto`).join(",") };
  for (const [provider, over] of Object.entries(rows)) for (const made of [{}, { source: "web", approved_at: null, approved_by: null }]) {
    const moved = makeDb({ scheduled_posts: [row({ provider, ...over, ...made })] }); const e1 = emailMock();
    const out = plain(await svc(moved, e1, env).updatePost(auto, P, { scheduled_for: iso(NOW + 2 * HOUR) }));
    const r = moved.tables.scheduled_posts[0];
    assert.deepEqual([out.status, out.approval_required, r.status, r.scheduled_for, r.approved_at], ["pending_approval", true, "pending_approval", iso(NOW + 2 * HOUR), null], provider);
    assert.deepEqual(e1.sent.map((m) => m.name), ["sendApprovalNeededEmail"]);

    const failed = makeDb({ scheduled_posts: [row({ provider, ...over, ...made, status: "failed", last_error: "boom" })] });
    assert.equal(plain(await svc(failed, emailMock(), env).retryPost(auto, P)).status, "pending_approval", provider);
  }
  // Instagram keeps its rule: a person approved it, and an Auto key may move it.
  const ig = makeDb({ scheduled_posts: [row()] });
  assert.equal(plain(await svc(ig).updatePost(auto, P, { scheduled_for: iso(NOW + 2 * HOUR) })).status, "scheduled");
});

test("a video YouTube or TikTok already holds is only asked about, also after the rule above; Pinterest's check would post, so it waits", async () => {
  const held = (over) => makeDb({ scheduled_posts: [row({ status: "failed", ig_container_id: "their-id", last_error: "Couldn't confirm this", ...over })] });
  const auto = testActor({ mode: "auto" });
  for (const over of [{ provider: "youtube", platform_account_id: A.yt, title: "V" }, { provider: "tiktok", platform_account_id: A.tt }]) {
    const db = held(over);
    assert.equal(plain(await svc(db, emailMock(), PREVIEW).retryPost(auto, P)).status, "processing");
    assert.equal(db.tables.scheduled_posts[0].ig_container_id, "their-id");
  }
  assert.equal(plain(await svc(held({ provider: "pinterest", platform_account_id: A.pin, title: "P" }), emailMock(), PREVIEW).retryPost(auto, P)).status, "pending_approval");
});

// ---- Text-only posts made on the website ----

/** As /api/scheduled-posts/create stores one: no video, its words in text_post_content. */
const textPost = (over = {}) => row({ provider: "linkedin", platform_account_id: A.li, upload_id: null, post_type: "text", text_post_content: { body: "Hello", hashtags: ["a"] },
  title: "", description: "", source: "web", approved_at: null, approved_by: null, ...over });

test("a text-only post from the website can't be edited or retried by any key: a clear message, and nothing changes", async () => {
  for (const mode of ["prepare", "auto"]) {
    for (const [status, input] of [["scheduled", { caption: "new" }], ["scheduled", { scheduled_for: iso(NOW + 2 * HOUR) }], ["scheduled", { caption: "" }], ["failed", null]]) {
      const db = makeDb({ scheduled_posts: [textPost({ status, last_error: status === "failed" ? "boom" : null })] }); const emails = emailMock();
      const before = JSON.stringify(db.tables.scheduled_posts);
      const s = svc(db, emails, PREVIEW);
      await assert.rejects(input ? s.updatePost(testActor({ mode }), P, input) : s.retryPost(testActor({ mode }), P), (e) =>
        e.code === (input ? "post_not_editable" : "post_not_retryable") && e.status === 409 && e.details.reason === "text_post"
        && /text-only post made on the ClipDash website/.test(e.message) && /Nothing was changed\. The person can .*Scheduled page/.test(e.message));
      assert.equal(JSON.stringify(db.tables.scheduled_posts), before, `${mode} ${status}`);
      assert.deepEqual([db.tables.api_audit_log.length, (db.tables.api_rate_counters ?? []).length, emails.sent.length], [0, 0, 0]);
    }
  }
});

test("a post without a video is only a text-only post when it says so, also where the text columns do not exist", async () => {
  const NO_TEXT_COLUMNS = Object.keys(row()).concat("last_error", "posted_at", "platform_post_id", "ig_container_id", "ig_container_created_at", "approval_email_sent_at",
    ...["youtube", "tiktok", "instagram", "facebook", "linkedin", "bluesky", "x", "pinterest"].map((p) => `${p}_settings`));
  const old = (over) => makeDb({ scheduled_posts: [row(over)] }, { columns: { ...COLUMNS, scheduled_posts: NO_TEXT_COLUMNS } });
  // Editing works as before.
  const db = old({});
  assert.equal(plain(await svc(db).updatePost(testActor(), P, { caption: "new" })).caption, "new");
  // A video post whose upload is gone: the message about the video, not the one about text posts.
  await assert.rejects(svc(old({ status: "failed", last_error: "boom", upload_id: null })).retryPost(testActor(), P), code("upload_deleted"));
});
