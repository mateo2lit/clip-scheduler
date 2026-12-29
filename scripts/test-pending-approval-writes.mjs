// Run: node --test scripts/test-pending-approval-writes.mjs
// Website write paths and posts waiting for approval: nothing on the website changes a
// pending_approval row without moving its pending_since (the value an approval must match), and a
// website Retry never lets an API post that no person approved skip approval.
import test from "node:test";
import assert from "node:assert/strict";
import { callRoute, fakeDb, eqArg, nextServer, teamAuthAs } from "./harness.mjs";
import { makeDb, loadService, emailMock, plain, COLUMNS, T, U, A, UP, NOW, HOUR, iso, id } from "./apiFixtures.mjs";
import { RENDER_FAILED_MESSAGE } from "../src/lib/renderGate.ts";

const P = id(2500), G = id(2501);
const owner = teamAuthAs({ userId: U.me, teamId: T.team, role: "owner" });
const row = (over = {}) => ({ id: P, group_id: G, team_id: T.team, user_id: U.me, upload_id: UP.ready, provider: "instagram", platform_account_id: A.ig,
  status: "scheduled", title: "Title", description: "old", privacy_status: null, scheduled_for: iso(NOW + HOUR), needs_choices: [], source: "web",
  pending_since: null, approved_at: null, approval_email_sent_at: null, thumbnail_path: null, last_error: null, created_at: iso(NOW - 2 * HOUR), ...over });
const route = (rel, db, emails = emailMock()) => loadService(rel, db, { emails, mocks: { "@/lib/teamAuth": owner } });
const sp = (db, pid = P) => db.tables.scheduled_posts.find((r) => r.id === pid);

/** Every scheduled_posts row changes status just before the route's write (a worker claim, an approval). */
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

// ── PATCH /api/scheduled-posts/{id} (the Scheduled page's Edit) ──────────────

const ITEM = "src/app/api/scheduled-posts/[id]/route.ts";
const patch = (db, body) => callRoute(route(ITEM, db).PATCH, { method: "PATCH", body, params: { id: P } });

test("website edit: a post waiting for approval is not edited here (it is edited on the approval page)", async () => {
  const db = makeDb({ scheduled_posts: [row({ status: "pending_approval", source: "api", pending_since: iso(NOW - HOUR) })] });
  const res = await patch(db, { description: "new" });
  assert.equal(res.status, 409);
  assert.deepEqual([sp(db).description, sp(db).pending_since], ["old", iso(NOW - HOUR)]);
});

test("website edit: the update is conditional on the status it read", async () => {
  const db = makeDb({ scheduled_posts: [row()] });
  assert.equal((await patch(db, { description: "new" })).status, 200);
  assert.equal(sp(db).description, "new");

  for (const status of ["posting", "pending_approval"]) {
    const raced = makeDb({ scheduled_posts: [row()] });
    changeBeforeWrite(raced, status);
    const res = await patch(raced, { description: "new" });
    assert.equal(res.status, 409, status);
    assert.match(res.body.error, /can't be changed/);
    assert.equal(sp(raced).description, "old", status);
  }
});

// ── DELETE /api/scheduled-posts/{id} (Calendar's Cancel) ─────────────────────

const del = (db, pid = P) => callRoute(route(ITEM, db).DELETE, { method: "DELETE", params: { id: pid } });

test("DELETE /api/scheduled-posts/{id} cancels a pending row; a posted one is still refused", async () => {
  const db = makeDb({ scheduled_posts: [row({ status: "pending_approval", source: "api" }), row({ id: id(2502), status: "posted" })] });
  assert.equal((await del(db)).status, 200);
  assert.equal(sp(db), undefined);
  const refused = await del(db, id(2502));
  assert.deepEqual([refused.status, refused.body.error], [409, "not_scheduled"]);
  assert.ok(sp(db, id(2502)));
});

test("DELETE never removes a row the worker claimed in between", async () => {
  const db = makeDb({ scheduled_posts: [row()] });
  changeBeforeWrite(db, "posting");
  assert.equal((await del(db)).status, 409);
  assert.equal(sp(db).status, "posting");
});

// ── Reschedule and the draft group delete: never touch pending rows ──────────

test("reschedule moves only scheduled rows, never a pending one", async () => {
  const db = fakeDb({ scheduled_posts: () => ({ data: [{ id: P }], error: null }) });
  const r = loadService("src/app/api/scheduled-posts/reschedule/route.ts", { client: db }, { mocks: { "@/lib/teamAuth": owner, "@/lib/supabaseAdmin": { supabaseAdmin: db } } });
  const res = await callRoute(r.PATCH, { method: "PATCH", body: { groupId: G, scheduledFor: iso(NOW + 2 * HOUR) } });
  assert.equal(res.status, 200);
  const upd = db.queries.find((q) => q.table === "scheduled_posts" && q.ops.includes("update"));
  assert.deepEqual(Object.keys(upd.payload), ["scheduled_for"]);
  assert.equal(eqArg(upd, "status"), "scheduled");
  assert.equal(eqArg(upd, "team_id"), T.team);
});

test("the group delete removes drafts only", async () => {
  const db = fakeDb({ scheduled_posts: () => ({ data: null, error: null }) });
  const r = loadService("src/app/api/scheduled-posts/route.ts", { client: db }, { mocks: { "@/lib/teamAuth": owner, "@/lib/supabaseAdmin": { supabaseAdmin: db } } });
  assert.equal((await callRoute(r.DELETE, { method: "DELETE", url: `https://clipdash.test/api/scheduled-posts?groupId=${G}` })).status, 200);
  const q = db.queries.find((x) => x.table === "scheduled_posts" && x.ops.includes("delete"));
  assert.equal(eqArg(q, "status"), "draft");
});

// ── POST /api/admin/set-thumbnail ─────────────────────────────────────────────

test("set-thumbnail: a pending row gets the cover and a new pending_since; other rows only the cover", async () => {
  const OTHER = id(2503), ELSEWHERE = id(2504);
  const db = makeDb({ scheduled_posts: [
    row({ status: "pending_approval", source: "api", pending_since: iso(NOW - HOUR) }),
    row({ id: OTHER, status: "scheduled" }),
    row({ id: ELSEWHERE, status: "pending_approval", upload_id: id(2599), pending_since: iso(NOW - HOUR) }),
  ] });
  const r = route("src/app/api/admin/set-thumbnail/route.ts", db);
  const cover = `${T.team}/thumbnails/new.jpg`;
  assert.equal((await callRoute(r.POST, { method: "POST", body: { uploadId: UP.ready, thumbnailPath: cover } })).status, 200);
  assert.deepEqual([sp(db).thumbnail_path, sp(db).pending_since], [cover, iso(NOW)]);
  assert.deepEqual([sp(db, OTHER).thumbnail_path, sp(db, OTHER).pending_since, sp(db, OTHER).status], [cover, null, "scheduled"]);
  assert.deepEqual([sp(db, ELSEWHERE).thumbnail_path, sp(db, ELSEWHERE).pending_since], [null, iso(NOW - HOUR)]);
});

// ── Retry on the website: PATCH /api/scheduled-posts/{id}/retry ───────────────

const RETRY = "src/app/api/scheduled-posts/[id]/retry/route.ts";
const retry = (db, emails, pid = P) => callRoute(route(RETRY, db, emails).PATCH, { method: "PATCH", params: { id: pid } });
const failed = (over = {}) => row({ status: "failed", last_error: "Instagram said no", scheduled_for: iso(NOW - 3 * HOUR), ...over });

test("website retry: an API post no person approved goes to approval, not straight back to scheduled", async () => {
  const db = makeDb({ scheduled_posts: [failed({ source: "api", approval_email_sent_at: iso(NOW - 10 * 60_000) })] });
  const emails = emailMock();
  const res = await retry(db, emails);
  assert.deepEqual([res.status, res.body], [200, { ok: true, status: "pending_approval" }]);
  const r = sp(db);
  assert.deepEqual([r.status, r.pending_since, r.scheduled_for, r.last_error, r.group_id], ["pending_approval", iso(NOW), iso(NOW), null, G]);
  // The approval email starts over (its throttle cleared), to the person who connected the account.
  assert.deepEqual(emails.sent.map((m) => m.name), ["sendApprovalNeededEmail"]);
  assert.equal(emails.sent[0].args[0], "owner@example.test");
});

test("website retry: an MCP post without a group becomes a group of one; TikTok's choices are asked again", async () => {
  const db = makeDb({ scheduled_posts: [failed({ source: "mcp", group_id: null, provider: "tiktok", platform_account_id: A.tt })] });
  assert.equal((await retry(db)).body.status, "pending_approval");
  assert.deepEqual([sp(db).group_id, plain(sp(db).needs_choices)], [P, ["tiktok"]]);
});

test("website retry: website posts and approved API posts go back to scheduled as before, with no email", async () => {
  for (const over of [{ source: "web" }, { source: "api", approved_at: iso(NOW - 5 * HOUR) }]) {
    const db = makeDb({ scheduled_posts: [failed(over)] });
    const emails = emailMock();
    const res = await retry(db, emails);
    assert.deepEqual([res.status, res.body], [200, { ok: true }], JSON.stringify(over));
    assert.deepEqual([sp(db).status, sp(db).last_error, sp(db).pending_since], ["scheduled", null, null]);
    assert.equal(emails.sent.length, 0);
  }
});

test("website retry: an unapproved API post YouTube, TikTok or Instagram already holds is checked on, never sent to approval to be uploaded twice", async () => {
  const held = { source: "api", ig_container_id: "their-id", last_error: "Still processing at Instagram. Retry checks again and won't post twice." };
  const db = makeDb({ scheduled_posts: [failed(held)] });
  assert.deepEqual((await retry(db)).body, { ok: true, rechecking: true });
  assert.deepEqual([sp(db).status, sp(db).ig_container_id], ["ig_processing", "their-id"]);
  // On X the post itself is not made yet, so it still waits for a person.
  const x = makeDb({ scheduled_posts: [failed({ ...held, provider: "x", platform_account_id: A.x1, last_error: "Still processing at X." })] });
  assert.equal((await retry(x)).body.status, "pending_approval");
});

test("website retry: only while the post is still failed", async () => {
  for (const source of ["web", "api"]) {
    const db = makeDb({ scheduled_posts: [failed({ source })] });
    changeBeforeWrite(db, "posting");
    const res = await retry(db);
    assert.equal(res.status, 409, source);
    assert.equal(sp(db).status, "posting", source);
  }
  const notFailed = makeDb({ scheduled_posts: [row({ status: "pending_approval", source: "api" })] });
  assert.equal((await retry(notFailed)).status, 409);
});

// ── AI Clips caption-burn retry ───────────────────────────────────────────────

const BJ = id(2600), BURNED = id(2601), SOURCE_UP = id(2602);
function burnDb(rows, opts = {}) {
  const src = `${T.team}/src.mp4`;
  return makeDb({
    ai_clip_burn_jobs: [{ id: BJ, team_id: T.team, source_job_id: "j", clip_index: 0, source_clip_path: src, subtitle_data: [], subtitle_style: {},
      mode: "portrait_auto", status: "failed", created_at: iso(NOW - HOUR), updated_at: iso(NOW - HOUR) }],
    uploads: [{ id: BURNED, team_id: T.team, bucket: "clips", file_path: `${T.team}/ai_burned.mp4`, render_job_id: BJ, render_status: "failed" },
      { id: SOURCE_UP, team_id: T.team, bucket: "clips", file_path: src }],
    scheduled_posts: rows,
  }, { objects: { [`clips/${src}`]: { bytes: new Uint8Array([0, 0, 0, 8, 0x66, 0x74, 0x79, 0x70]), contentType: "video/mp4" } }, ...opts });
}

test("caption-burn retry: website and approved posts go back to scheduled; an API post no person approved goes to approval", async () => {
  const caption = { upload_id: BURNED, last_error: RENDER_FAILED_MESSAGE };
  const WEB = id(2610), APPROVED = id(2611), UNAPPROVED = id(2612), OTHER_ERROR = id(2613);
  const db = burnDb([
    failed({ ...caption, id: WEB, source: "web" }),
    failed({ ...caption, id: APPROVED, source: "api", approved_at: iso(NOW - 5 * HOUR) }),
    failed({ ...caption, id: UNAPPROVED, source: "api" }),
    failed({ id: OTHER_ERROR, upload_id: BURNED, source: "api", last_error: "Instagram said no" }),
  ]);
  const emails = emailMock();
  const dispatched = [];
  const r = loadService("src/app/api/ai-clips/burn/[id]/retry/route.ts", db, { emails, mocks: {
    "@/lib/teamAuth": owner, "@/lib/aiClipBurn": { dispatchBurnWorkflow: async (inputs) => { dispatched.push(inputs); } } } });
  const res = await callRoute(r.POST, { method: "POST", params: { id: BJ } });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.equal(dispatched.length, 1);
  assert.deepEqual([WEB, APPROVED, UNAPPROVED, OTHER_ERROR].map((x) => sp(db, x).status), ["scheduled", "scheduled", "pending_approval", "failed"]);
  assert.deepEqual([sp(db, UNAPPROVED).pending_since, sp(db, UNAPPROVED).last_error], [iso(NOW), null]);
  assert.equal(sp(db, WEB).pending_since, null);
  // No email while the captions render (the approval page could not show the video yet); the
  // posts wait on the Scheduled page.
  assert.deepEqual(emails.sent, []);
  assert.equal(sp(db, UNAPPROVED).approval_email_sent_at, null);
});

// ── Both retries on a database the Phase 1a migration has not reached ─────────

/** scheduled_posts as it was before the migration: filters, updates and select lists naming a new column fail. */
const LEGACY_POST_COLUMNS = ["id", "group_id", "team_id", "user_id", "upload_id", "provider", "platform_account_id", "status", "title", "description",
  "privacy_status", "scheduled_for", "posted_at", "last_error", "platform_post_id", "created_at", "thumbnail_path", "ig_container_id",
  "ig_container_created_at", "platform_media_id", "youtube_settings", "tiktok_settings", "instagram_settings", "facebook_settings",
  "linkedin_settings", "bluesky_settings", "x_settings", "pinterest_settings"];
const legacyRow = (r) => Object.fromEntries(Object.entries(r).filter(([k]) => LEGACY_POST_COLUMNS.includes(k)));
const legacyOpts = { columns: { ...COLUMNS, scheduled_posts: LEGACY_POST_COLUMNS } };

/** Every read of scheduled_posts fails with `code` (writes are left alone). */
function failPostReads(db, code = "57014") {
  const from = db.client.from;
  db.client.from = (table) => {
    const q = from(table);
    if (table !== "scheduled_posts") return q;
    let writes = false;
    const proxy = new Proxy(q, { get(target, prop) {
      if (prop === "update" || prop === "insert" || prop === "delete") writes = true;
      if (prop === "then" && !writes) return (resolve) => resolve({ data: null, error: { code, message: "canceling statement due to statement timeout" }, count: null });
      const v = target[prop];
      return typeof v === "function" ? (...a) => (v(...a), proxy) : v;
    } });
    return proxy;
  };
}

test("website retry without the new columns: retries as before (scheduled, no approval step)", async () => {
  const db = makeDb({ scheduled_posts: [legacyRow(failed())] }, legacyOpts);
  const emails = emailMock();
  const res = await retry(db, emails);
  assert.deepEqual([res.status, res.body], [200, { ok: true }]);
  assert.deepEqual([sp(db).status, sp(db).last_error], ["scheduled", null]);
  assert.equal(emails.sent.length, 0);
  // Not failed: still refused.
  const notFailed = makeDb({ scheduled_posts: [legacyRow(row({ status: "scheduled" }))] }, legacyOpts);
  assert.equal((await retry(notFailed)).status, 409);
});

test("website retry: a read error is a 500 in the website's error shape, not a 404; nothing changes", async () => {
  const db = makeDb({ scheduled_posts: [failed()] });
  failPostReads(db);
  const res = await retry(db);
  assert.equal(res.status, 500);
  assert.equal(res.body.ok, false);
  assert.equal(typeof res.body.error, "string");
  assert.equal(sp(db).status, "failed");
  // A malformed id is still "Not found".
  const bad = makeDb({ scheduled_posts: [failed()] });
  failPostReads(bad, "22P02");
  assert.equal((await retry(bad, undefined, "not-a-uuid")).status, 404);
});

test("caption-burn retry without the new columns: posts waiting on the captions go back to scheduled as before", async () => {
  const caption = { upload_id: BURNED, last_error: RENDER_FAILED_MESSAGE };
  const WEB = id(2620), OTHER_ERROR = id(2621);
  const db = burnDb([legacyRow(failed({ ...caption, id: WEB })), legacyRow(failed({ id: OTHER_ERROR, upload_id: BURNED, last_error: "Instagram said no" }))], legacyOpts);
  const dispatched = [];
  const r = loadService("src/app/api/ai-clips/burn/[id]/retry/route.ts", db, { mocks: {
    "@/lib/teamAuth": owner, "@/lib/aiClipBurn": { dispatchBurnWorkflow: async (inputs) => { dispatched.push(inputs); } } } });
  const res = await callRoute(r.POST, { method: "POST", params: { id: BJ } });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.equal(dispatched.length, 1);
  assert.deepEqual([WEB, OTHER_ERROR].map((x) => sp(db, x).status), ["scheduled", "failed"]);
});

test("caption-burn retry: a read error of the waiting posts is a 500 before anything changes", async () => {
  const db = burnDb([failed({ upload_id: BURNED, last_error: RENDER_FAILED_MESSAGE })]);
  failPostReads(db);
  const dispatched = [];
  const r = loadService("src/app/api/ai-clips/burn/[id]/retry/route.ts", db, { mocks: {
    "@/lib/teamAuth": owner, "@/lib/aiClipBurn": { dispatchBurnWorkflow: async (inputs) => { dispatched.push(inputs); } } } });
  const res = await callRoute(r.POST, { method: "POST", params: { id: BJ } });
  assert.equal(res.status, 500);
  assert.deepEqual([res.body.ok, typeof res.body.error], [false, "string"]);
  assert.deepEqual([dispatched.length, db.tables.ai_clip_burn_jobs.length, db.tables.uploads.find((u) => u.id === BURNED).render_status], [0, 1, "failed"]);
});

// ── The fallback is decided by the approval columns themselves ────────────────

/** A migrated scheduled_posts that lacks one other column the wide read names (pinterest_settings). */
const OTHER_COLUMN_MISSING = { columns: { ...COLUMNS, scheduled_posts: [...LEGACY_POST_COLUMNS.filter((c) => c !== "pinterest_settings"),
  "source", "approved_at", "approved_by", "pending_since", "needs_choices", "approval_email_sent_at", "created_by_key_id", "created_by_client_id"] } };

/** Reads of scheduled_posts return only the columns they name, as in production (the fake returns whole rows). */
function projectPostReads(db) {
  const from = db.client.from;
  db.client.from = (table) => {
    const q = from(table);
    if (table !== "scheduled_posts") return q;
    let cols = null;
    const pick = (o) => (o && typeof o === "object" ? Object.fromEntries(cols.filter((c) => c in o).map((c) => [c, o[c]])) : o);
    const proxy = new Proxy(q, { get(target, prop) {
      const v = target[prop];
      if (prop === "then") {
        return (resolve, reject) => v((r) => (cols && r?.data ? { ...r, data: Array.isArray(r.data) ? r.data.map(pick) : pick(r.data) } : r)).then(resolve, reject);
      }
      if (typeof v !== "function") return v;
      return (...a) => {
        if (prop === "select") cols = (a[0] ?? "*") === "*" ? null : String(a[0]).split(",").map((c) => c.trim());
        if (prop === "update" || prop === "insert" || prop === "delete") cols = null;
        v(...a);
        return proxy;
      };
    } });
    return proxy;
  };
}

test("website retry: another missing column is a 500, never a plain retry that skips the approval rule", async () => {
  const db = makeDb({ scheduled_posts: [failed({ source: "api" })] }, OTHER_COLUMN_MISSING);
  projectPostReads(db);
  const emails = emailMock();
  const res = await retry(db, emails);
  assert.equal(res.status, 500);
  assert.deepEqual([res.body.ok, typeof res.body.error], [false, "string"]);
  assert.equal(sp(db).status, "failed");
  assert.equal(emails.sent.length, 0);
});

test("caption-burn retry: another missing column is a 500 before anything changes", async () => {
  const db = burnDb([failed({ upload_id: BURNED, last_error: RENDER_FAILED_MESSAGE, source: "api" })], OTHER_COLUMN_MISSING);
  const dispatched = [];
  const r = loadService("src/app/api/ai-clips/burn/[id]/retry/route.ts", db, { mocks: {
    "@/lib/teamAuth": owner, "@/lib/aiClipBurn": { dispatchBurnWorkflow: async (inputs) => { dispatched.push(inputs); } } } });
  const res = await callRoute(r.POST, { method: "POST", params: { id: BJ } });
  assert.equal(res.status, 500);
  assert.deepEqual([dispatched.length, db.tables.ai_clip_burn_jobs.length, db.tables.scheduled_posts[0].status], [0, 1, "failed"]);
});

test("website retry: the approval email goes to the person who connected the account, whoever made the post", async () => {
  // Made by a teammate on the owner's Instagram account.
  const db = makeDb({ scheduled_posts: [failed({ source: "api", user_id: U.mate })] });
  const emails = emailMock();
  assert.equal((await retry(db, emails)).body.status, "pending_approval");
  assert.deepEqual(emails.sent.map((m) => [m.name, m.args[0]]), [["sendApprovalNeededEmail", "owner@example.test"]]);
});
