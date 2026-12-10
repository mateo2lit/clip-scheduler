// Run: node --test scripts/test-approvals.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { callRoute, loadTs, nextServer, teamAuthAs } from "./harness.mjs";
import { makeDb, loadService, webActor, plain, T, U, A, UP, KEY, NOW, HOUR, iso, id, ENV } from "./apiFixtures.mjs";

const PREVIEW = { ...ENV, API_PREVIEW_TEAM_IDS: T.team };
const G = id(2000);
const r = (n, account, provider, over = {}) => ({ id: id(2000 + n), group_id: G, team_id: T.team, user_id: U.me, upload_id: UP.ready, provider,
  platform_account_id: account, status: "pending_approval", title: "", description: "Hello", privacy_status: "private", scheduled_for: iso(NOW + HOUR),
  needs_choices: [], source: "api", created_by_key_id: KEY.mine, pending_since: iso(NOW - HOUR), created_at: iso(NOW - HOUR + n), ...over });
const group = () => [
  r(1, A.bsky, "bluesky"),
  r(2, A.tt, "tiktok", { needs_choices: ["tiktok"], tiktok_settings: { cover_timestamp_ms: 1500 } }),
  r(3, A.yt, "youtube", { needs_choices: ["privacy_status", "made_for_kids"], title: "Untitled Clip" }),
  r(4, A.pin, "pinterest", { needs_choices: ["board_id"] }),
];
const KEY_ROW = { id: KEY.mine, team_id: T.team, user_id: U.me, name: "Claude Desktop", key_prefix: "cd_live_abcd", key_hash: "h", mode: "prepare",
  allowed_account_ids: null, expires_at: null, last_used_at: null, revoked_at: null, created_at: iso(NOW - 48 * HOUR) };
const db0 = (posts, extra = {}) => makeDb({ scheduled_posts: posts, api_keys: [KEY_ROW], ...extra });
const svc = (db, env = PREVIEW, mocks = {}) => loadService("src/lib/services/approvals.ts", db, { env, mocks });
const view = async (db, web = webActor()) => plain(await svc(db).getApprovalView(web, G));
const code = (c, status) => (e) => e.code === c && (status === undefined || e.status === status);

test("contentVersion changes with any content or pending_since and ignores row order and key order", () => {
  const { contentVersion } = svc(makeDb());
  const base = { id: "a", upload_id: "u", provider: "x", title: "t", description: "d", privacy_status: "private", scheduled_for: iso(NOW),
    pending_since: "2026-12-09 11:00:00.123456+00", settings: { b: 1, a: 2 } };
  const v = contentVersion([base, { ...base, id: "b" }]);
  assert.match(v, /^[0-9a-f]{32}$/);
  assert.equal(contentVersion([{ ...base, id: "b" }, { ...base, settings: { a: 2, b: 1 } }]), v);
  for (const change of [{ upload_id: "v" }, { title: "T" }, { description: "D" }, { privacy_status: "public" }, { settings: { a: 3 } },
    { scheduled_for: iso(NOW + 1000) }, { pending_since: "2026-12-09 11:00:00.123457+00" }, { provider: "bluesky" }]) {
    assert.notEqual(contentVersion([{ ...base, ...change }, { ...base, id: "b" }]), v, JSON.stringify(change));
  }
});

test("the view shows each pending row as it will be sent, the needed choices, who prepared it and a short-lived preview URL, never tokens", async () => {
  const v = await view(db0(group()));
  assert.match(v.content_version, /^[0-9a-f]{32}$/);
  assert.equal(v.group_id, G);
  assert.deepEqual(v.rows.map((x) => x.post_id), [id(2001), id(2002), id(2003), id(2004)]);
  assert.deepEqual(v.rows.map((x) => x.needs), [[], ["tiktok"], ["privacy_status", "made_for_kids"], ["board_id"]]);
  assert.deepEqual(v.rows[1].published_text, { title: null, caption: "Hello", truncated: false, will_fail: null });
  assert.deepEqual(v.rows[1].account, { id: A.tt, display_name: "tiktok 25" });
  assert.deepEqual(v.rows[1].settings, { cover_timestamp_ms: 1500 });
  // Privacy that a person still chooses is not shown as decided.
  assert.deepEqual(v.rows.map((x) => x.privacy_status), ["private", null, null, "private"]);
  assert.deepEqual(v.rows.map((x) => x.posts_when_approved), ["at_time", "at_time", "at_time", "at_time"]);
  assert.deepEqual(v.created_by, { source: "api", key_name: "Claude Desktop" });
  assert.deepEqual(v.upload, { id: UP.ready, preview_url: `https://supabase.test/signed/clips/${T.team}/clip-41.mp4?expires=900`,
    duration_seconds: 12.5, width: 1080, height: 1920 });
  assert.ok(!JSON.stringify(v).includes("SECRET"));
  assert.equal(v.other_rows, undefined, "rows the approver can't approve are never listed");
});

test("a past time posts as soon as it is approved; a deleted video has no preview; a will_fail row says so", async () => {
  const db = db0([r(1, A.bsky, "bluesky", { scheduled_for: iso(NOW - 5 * 60_000) }), r(3, A.yt, "youtube", { title: "  " })]);
  db.tables.uploads.find((u) => u.id === UP.ready).storage_deleted = true;
  const v = await view(db);
  assert.deepEqual(v.rows.map((x) => x.posts_when_approved), ["now", "at_time"]);
  assert.equal(v.upload.preview_url, null);
  assert.match(v.rows[1].published_text.will_fail, /YouTube needs a title/);
});

test("only the person who connected the accounts sees a group; anyone else gets group_not_found, and it is logged", async () => {
  // The owner opens a group whose pending row is on a teammate's account.
  const db = db0([r(1, A.mateBsky, "bluesky", { user_id: U.mate })]);
  await assert.rejects(svc(db).getApprovalView(webActor(), G), code("group_not_found", 404));
  assert.deepEqual([db.tables.api_audit_log.at(-1).action, db.tables.api_audit_log.at(-1).outcome, db.tables.api_audit_log.at(-1).target_id],
    ["approval_denied", "denied", G]);
  // A member opens the owner's group; someone from another team; a malformed id; an unknown id.
  await assert.rejects(svc(db0(group())).getApprovalView(webActor({ userId: U.mate, role: "member" }), G), code("group_not_found"));
  await assert.rejects(svc(db0(group())).getApprovalView(webActor({ teamId: T.otherTeam, userId: U.outsider }), G), code("group_not_found"));
  await assert.rejects(svc(db0(group())).getApprovalView(webActor(), "not-a-uuid"), code("group_not_found"));
  await assert.rejects(svc(db0(group())).getApprovalView(webActor(), id(2999)), code("group_not_found"));
  await assert.rejects(svc(db0(group())).rejectGroup(webActor({ userId: U.mate, role: "member" }), G), code("group_not_found"));
});

test("a mixed group shows only the approver's own pending rows; a teammate's and non-pending rows are never listed or counted", async () => {
  const db = db0([
    r(1, A.bsky, "bluesky"),
    r(5, A.ig, "instagram", { status: "scheduled", approved_at: iso(NOW - HOUR) }),
    r(6, A.mateBsky, "bluesky", { user_id: U.mate, description: "Teammate text" }),
    r(7, A.x1, "x", { status: "posted" }),
  ]);
  const v = await view(db);
  assert.deepEqual(v.rows.map((x) => x.post_id), [id(2001)]);
  const text = JSON.stringify(v);
  for (const hidden of [id(2005), id(2006), id(2007), A.mateBsky, "Teammate text"]) assert.ok(!text.includes(hidden), hidden);
  // The version covers only the approver's rows: a change to a teammate's row does not change it.
  db.tables.scheduled_posts.find((x) => x.id === id(2006)).description = "changed";
  assert.equal((await view(db)).content_version, v.content_version);
});

test("reject deletes only the approver's pending rows, keeps the upload, and logs it without the caption", async () => {
  const db = db0([
    r(1, A.bsky, "bluesky"),
    r(5, A.ig, "instagram", { status: "scheduled" }),
    r(6, A.mateBsky, "bluesky", { user_id: U.mate }),
  ]);
  assert.deepEqual(plain(await svc(db).rejectGroup(webActor(), G)), { group_id: G, deleted: [id(2001)] });
  assert.deepEqual(db.tables.scheduled_posts.map((x) => x.id), [id(2005), id(2006)]);
  assert.ok(db.tables.uploads.some((u) => u.id === UP.ready));
  const entry = db.tables.api_audit_log.at(-1);
  assert.deepEqual([entry.action, entry.outcome, entry.target_type, entry.target_id, entry.actor_kind, entry.user_id], ["group_rejected", "ok", "post_group", G, "web", U.me]);
  assert.ok(!String(entry.detail).includes("Hello"));
  // Nothing of the approver's is pending any more.
  await assert.rejects(svc(db).rejectGroup(webActor(), G), code("group_not_found"));
});

test("reject deletes conditionally: a row that left pending_approval after the read is not deleted", async () => {
  const db = db0([r(1, A.bsky, "bluesky")]);
  const realFrom = db.client.from;
  let reads = 0;
  db.client.from = (table) => {
    // The second scheduled_posts call is the delete: the worker or an approval got there first.
    if (table === "scheduled_posts" && ++reads === 2) db.tables.scheduled_posts[0].status = "scheduled";
    return realFrom(table);
  };
  await assert.rejects(svc(db).rejectGroup(webActor(), G), code("nothing_pending", 409));
  assert.equal(db.tables.scheduled_posts.length, 1);
  assert.ok(!db.tables.api_audit_log.some((x) => x.action === "group_rejected"));
});

test("approval routes: session only, envelope, no-store; a login failure keeps the website's shape", async () => {
  const db = db0(group());
  const auth = (ctx) => ({ "@/lib/teamAuth": ctx ? teamAuthAs(ctx) : { getTeamContext: async () => ({ ok: false, error: Response.json({ ok: false, error: "Missing Authorization token" }, { status: 401 }) }) } });
  const me = { userId: U.me, teamId: T.team, role: "owner" };
  const get = await callRoute(loadService("src/app/api/approvals/[groupId]/route.ts", db, { env: PREVIEW, mocks: auth(me) }).GET, { params: { groupId: G } });
  assert.deepEqual([get.status, get.body.ok, get.body.data.rows.length, get.headers.get("cache-control")], [200, true, 4, "no-store"]);
  const anon = await callRoute(loadService("src/app/api/approvals/[groupId]/route.ts", db, { mocks: auth(null) }).GET, { params: { groupId: G } });
  assert.deepEqual([anon.status, anon.body], [401, { ok: false, error: "Missing Authorization token" }]);
  const mate = await callRoute(loadService("src/app/api/approvals/[groupId]/route.ts", db, { mocks: auth({ ...me, userId: U.mate, role: "member" }) }).GET, { params: { groupId: G } });
  assert.deepEqual([mate.status, mate.body.error.code], [404, "group_not_found"]);
  const rejected = await callRoute(loadService("src/app/api/approvals/[groupId]/reject/route.ts", db, { mocks: auth(me) }).POST, { method: "POST", params: { groupId: G } });
  assert.deepEqual([rejected.status, rejected.body.data.deleted.length], [200, 4]);
});

test("pinterest boards for the right account, and only the signed-in user's own account when one is named", async () => {
  const db = makeDb();
  db.tables.platform_accounts.find((a) => a.id === A.pin2).access_token = "PIN2-TOKEN";
  db.tables.platform_accounts.push({ id: id(34), provider: "pinterest", user_id: U.mate, team_id: T.team, access_token: "MATE-TOKEN" });
  const seen = [];
  const route = (ctx = { userId: U.me, teamId: T.team, role: "owner" }) => loadTs("src/app/api/pinterest/boards/route.ts", {
    mocks: { "next/server": nextServer, "@/lib/supabaseAdmin": { supabaseAdmin: db.client }, "@/lib/teamAuth": teamAuthAs(ctx) },
    fetch: async (url, init) => { seen.push(new Headers(init.headers).get("authorization")); return Response.json({ items: [{ id: "555", name: "Ideas", privacy: "PUBLIC" }] }); } });
  const res = await callRoute(route().GET, { url: `https://clipdash.test/api/pinterest/boards?accountId=${A.pin2}` });
  assert.deepEqual([res.status, res.body, seen], [200, { ok: true, boards: [{ id: "555", name: "Ideas" }] }, ["Bearer PIN2-TOKEN"]]);
  // A teammate's Pinterest account by id: not found, and its token is never used.
  const other = await callRoute(route().GET, { url: `https://clipdash.test/api/pinterest/boards?accountId=${id(34)}` });
  assert.deepEqual([other.status, other.body.ok, seen.length], [404, false, 1]);
  // Without an account id the composer's behaviour is unchanged (the team's first Pinterest account).
  const first = await callRoute(route().GET, { url: "https://clipdash.test/api/pinterest/boards" });
  assert.deepEqual([first.status, first.body.ok, seen.length], [200, true, 2]);
});
