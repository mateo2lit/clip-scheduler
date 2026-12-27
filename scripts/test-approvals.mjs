// Run: node --test scripts/test-approvals.mjs
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { callRoute, loadTs, nextServer, root, teamAuthAs } from "./harness.mjs";
import { makeDb, loadService, testActor, webActor, plain, T, U, A, UP, KEY, NOW, HOUR, iso, id, ENV } from "./apiFixtures.mjs";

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
const db0 = (posts, extra = {}, opts = {}) => makeDb({ scheduled_posts: posts, api_keys: [KEY_ROW], ...extra }, opts);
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
  assert.deepEqual(v.rows[1].account, { id: A.tt, display_name: "tiktok 25", profile_name: "tiktok 25" });
  assert.deepEqual(v.rows[1].settings, { cover_timestamp_ms: 1500 });
  // YouTube's and TikTok's privacy is the person's choice; elsewhere the column's default means nothing.
  assert.deepEqual(v.rows.map((x) => x.privacy_status), [null, null, null, null]);
  assert.deepEqual(v.rows.map((x) => x.posts_when_approved), ["at_time", "at_time", "at_time", "at_time"]);
  assert.deepEqual(v.created_by, { source: "api", key_name: "Claude Desktop", app: false });
  assert.deepEqual(v.upload, { id: UP.ready, preview_url: `https://supabase.test/signed/clips/${T.team}/clip-41.mp4?expires=900`, preview_unavailable: null,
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
  assert.deepEqual(plain(await svc(db).rejectGroup(webActor(), G)), { group_id: G, deleted: [id(2001)], remaining_content_version: null });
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

// ---- Approve ----

const tiktok = { privacy_level: "FOLLOWER_OF_CREATOR", allow_comments: true, allow_duet: false, allow_stitch: false, commercial: true, brand_organic: true, brand_content: false, music_consent: true, rights_consent: true };
const allChoices = { [id(2002)]: { tiktok }, [id(2003)]: { youtube: { privacy_status: "unlisted", made_for_kids: false } }, [id(2004)]: { pinterest: { board_id: "555" } } };
const CREATOR = { nickname: "tt", privacy_level_options: ["PUBLIC_TO_EVERYONE", "MUTUAL_FOLLOW_FRIENDS", "FOLLOWER_OF_CREATOR", "SELF_ONLY"],
  comment_disabled: false, duet_disabled: false, stitch_disabled: false, max_video_post_duration_sec: 600, can_post: true };
/** Platform lookups the approval makes on the server, recorded; `creator` / `boards` override the answers per account id. */
function platformMocks({ creator = {}, boards = {} } = {}) {
  const asked = { creator: [], boards: [] };
  return {
    asked,
    mocks: {
      "@/lib/tiktokCreatorInfo": { fetchTikTokCreatorInfo: async (scope) => {
        asked.creator.push(scope);
        const c = creator[scope.accountId];
        if (c instanceof Error) throw c;
        return c && c.ok === false ? c : { ok: true, accountId: scope.accountId, info: { ...CREATOR, ...c } };
      } },
      "@/lib/pinterestBoardLookup": { findPinterestBoard: async (scope, boardId) => {
        asked.boards.push(scope);
        const c = boards[scope.accountId];
        if (c instanceof Error) throw c;
        if (c && c.ok === false) return c;
        return { ok: true, board: (c?.boards ?? [{ id: "555", name: "Ideas" }]).find((b) => b.id === boardId) ?? null };
      } },
    },
  };
}
const approver = (db, { env = PREVIEW, ...platform } = {}) => {
  const p = platformMocks(platform);
  return { ...svc(db, env, p.mocks), asked: p.asked };
};
const approve = async (db, choices = {}, opts = {}) => {
  const v = await view(db);
  return plain(await approver(db, opts).approveGroup(opts.web ?? webActor(), G, { content_version: v.content_version, choices }));
};

test("approve writes every choice, merged into the stored settings, and schedules the rows", async () => {
  const db = db0(group());
  Object.assign(db.tables.scheduled_posts[2], { youtube_settings: { is_short: true, tags: ["a"], contains_synthetic_media: true } });
  Object.assign(db.tables.scheduled_posts[3], { pinterest_settings: { ai_generated: true, link: "https://example.test" } });
  const s = approver(db);
  const v = await view(db);
  const out = plain(await s.approveGroup(webActor(), G, { content_version: v.content_version, choices: allChoices }));
  assert.deepEqual(out.approved, [id(2001), id(2002), id(2003), id(2004)]);
  assert.deepEqual(out.scheduled_for, Object.fromEntries(out.approved.map((x) => [x, iso(NOW + HOUR)])));
  const byId = Object.fromEntries(db.tables.scheduled_posts.map((x) => [x.id, x]));
  for (const x of Object.values(byId)) assert.deepEqual([x.status, x.approved_by, x.approved_at, x.needs_choices], ["scheduled", U.me, iso(NOW), []]);
  assert.deepEqual(byId[id(2002)].tiktok_settings, { cover_timestamp_ms: 1500, privacy_level: "FOLLOWER_OF_CREATOR", allow_comments: true, allow_duet: false, allow_stitch: false, brand_organic_toggle: true, brand_content_toggle: false });
  assert.equal(byId[id(2002)].privacy_status, "FOLLOWER_OF_CREATOR");
  assert.deepEqual([byId[id(2003)].privacy_status, byId[id(2003)].youtube_settings], ["unlisted", { is_short: true, tags: ["a"], contains_synthetic_media: true, made_for_kids: false }]);
  assert.deepEqual(byId[id(2004)].pinterest_settings, { ai_generated: true, link: "https://example.test", board_id: "555" });
  // Creator info and boards were looked up on the server, for that account of this user.
  assert.deepEqual(plain(s.asked.creator), [{ teamId: T.team, accountId: A.tt, userId: U.me }]);
  assert.deepEqual(plain(s.asked.boards), [{ teamId: T.team, accountId: A.pin, userId: U.me }]);
  const entry = db.tables.api_audit_log.at(-1);
  assert.deepEqual([entry.action, entry.outcome, entry.target_id, entry.actor_kind, entry.user_id], ["group_approved", "ok", G, "web", U.me]);
  assert.ok(!String(entry.detail).includes("Hello"));
});

test("stale content_version: the caption changed after the page loaded", async () => {
  const db = db0(group());
  const v = await view(db);
  db.tables.scheduled_posts[0].description = "Edited by the agent";
  await assert.rejects(approver(db).approveGroup(webActor(), G, { content_version: v.content_version, choices: allChoices }), code("content_changed", 409));
  assert.ok(db.tables.scheduled_posts.every((x) => x.status === "pending_approval"));
});

test("an edit landing between the approver's read and the update: nothing is approved, same 409", async () => {
  const db = db0(group());
  const v = await view(db);
  const realRpc = db.client.rpc;
  db.client.rpc = async (name, params) => {
    if (name === "api_approve_rows") {
      // An API PATCH on the second row commits after approveGroup read the rows and checked
      // content_version, but before its update: caption changes and pending_since moves.
      const row = db.tables.scheduled_posts.find((x) => x.id === id(2002));
      Object.assign(row, { description: "Edited mid-approval", pending_since: iso(NOW + 1) });
    }
    return realRpc(name, params);
  };
  await assert.rejects(approver(db).approveGroup(webActor(), G, { content_version: v.content_version, choices: allChoices }), code("content_changed", 409));
  assert.ok(db.tables.scheduled_posts.every((x) => x.status === "pending_approval" && x.approved_at === undefined), "no row approved, not even the untouched ones");
  assert.ok(!db.tables.api_audit_log.some((x) => x.action === "group_approved"));
  const call = db.calls.find((c) => c.table === "rpc:api_approve_rows").args[0][1];
  assert.deepEqual(plain(call.p_rows.map((p) => p.pending_since)), [iso(NOW - HOUR), iso(NOW - HOUR), iso(NOW - HOUR), iso(NOW - HOUR)], "sends the pending_since it read");
});

test("pending_since goes to the RPC exactly as the database returned it (microseconds, offset), never through Date", async () => {
  const raw = "2026-12-09 11:00:00.123456+00";
  const db = db0([r(1, A.bsky, "bluesky", { pending_since: raw })]);
  await approve(db);
  const call = db.calls.find((c) => c.table === "rpc:api_approve_rows").args[0][1];
  assert.deepEqual(Object.keys(call).sort(), ["p_approved_by", "p_rows", "p_team_id"]);
  assert.deepEqual([call.p_team_id, call.p_approved_by, call.p_rows[0].pending_since], [T.team, U.me, raw]);
  assert.equal(db.tables.scheduled_posts[0].status, "scheduled");
});

test("missing choices are named per platform and account; TikTok's are asked even when needs_choices lost them", async () => {
  const db = db0(group());
  const v = await view(db);
  await assert.rejects(approver(db).approveGroup(webActor(), G, { content_version: v.content_version, choices: { [id(2003)]: allChoices[id(2003)], [id(2004)]: allChoices[id(2004)] } }),
    (e) => e.code === "choices_missing" && /TikTok \(tiktok 25\) still needs: privacy, comments, duet, stitch, disclosure and consent/.test(e.message));
  await assert.rejects(approver(db).approveGroup(webActor(), G, { content_version: v.content_version, choices: { ...allChoices, [id(2003)]: { youtube: { privacy_status: "public" } } } }),
    (e) => e.code === "choices_missing" && /YouTube \(youtube 24\) still needs: made for kids/.test(e.message));
  const db2 = db0([r(2, A.tt, "tiktok", { needs_choices: [] })]);
  await assert.rejects(approve(db2), (e) => e.code === "choices_missing" && /TikTok/.test(e.message));
  assert.ok(db.tables.scheduled_posts.concat(db2.tables.scheduled_posts).every((x) => x.status === "pending_approval"));
});

test("YouTube's privacy and made-for-kids are always the person's choice; what the API sent is a suggestion", async () => {
  // The API sent privacy only.
  const db = db0([r(1, A.bsky, "bluesky"), r(3, A.yt, "youtube", { needs_choices: ["made_for_kids"], privacy_status: "public", title: "T" })]);
  const yt = (await view(db)).rows[1];
  assert.deepEqual([yt.needs, yt.suggested, yt.privacy_status], [["privacy_status", "made_for_kids"], { privacy_status: "public" }, null]);
  await assert.rejects(approve(db, { [id(2003)]: { youtube: { made_for_kids: true } } }), (e) => e.code === "choices_missing" && /privacy/.test(e.message));
  await approve(db, { [id(2003)]: { youtube: { privacy_status: "private", made_for_kids: true } } });
  assert.deepEqual([db.tables.scheduled_posts[1].privacy_status, db.tables.scheduled_posts[1].youtube_settings], ["private", { made_for_kids: true }]);
  // It sent both: nothing is decided until the person says so. It sent neither: the column's "private" is not a suggestion.
  const both = db0([r(3, A.yt, "youtube", { needs_choices: [], privacy_status: "unlisted", title: "T", youtube_settings: { made_for_kids: false } })]);
  assert.deepEqual((await view(both)).rows[0].suggested, { privacy_status: "unlisted", made_for_kids: false });
  await assert.rejects(approve(both), code("choices_missing", 400));
  assert.deepEqual((await view(db0([r(3, A.yt, "youtube", { needs_choices: ["privacy_status", "made_for_kids"], title: "T" })]))).rows[0].suggested, {});
});

test("choices are only accepted for their own platform, and only for the approver's rows", async () => {
  const db = db0([r(1, A.bsky, "bluesky"), r(3, A.yt, "youtube", { title: "T" })]);
  const youtube = { privacy_status: "public", made_for_kids: false };
  const bad = [
    { [id(2001)]: { pinterest: { board_id: "555" } }, [id(2003)]: { youtube } }, // not a Pinterest row
    { [id(2003)]: { youtube }, [id(2999)]: { youtube } }, // not in this approval
  ];
  for (const choices of bad) await assert.rejects(approve(db, choices), code("validation_failed", 400), JSON.stringify(choices));
  assert.ok(db.tables.scheduled_posts.every((x) => x.status === "pending_approval"));
});

test("TikTok choices are checked on the server against that account's creator info and the video length", async () => {
  const one = () => db0([r(2, A.tt, "tiktok", { needs_choices: ["tiktok"] })]);
  const c = (over) => ({ [id(2002)]: { tiktok: { ...tiktok, ...over } } });
  const refused = async (opts, choices, pattern) => {
    const db = one();
    await assert.rejects(approve(db, choices, opts), (e) => e.code === "validation_failed" && pattern.test(e.message), String(pattern));
    assert.equal(db.tables.scheduled_posts[0].status, "pending_approval");
  };
  await refused({ creator: { [A.tt]: { privacy_level_options: ["PUBLIC_TO_EVERYONE", "SELF_ONLY"] } } }, c({}), /privacy/i);
  await refused({ creator: { [A.tt]: { can_post: false } } }, c({}), /doesn't let this account post right now/);
  await refused({ creator: { [A.tt]: { max_video_post_duration_sec: 10 } } }, c({}), /maximum duration of 10s/); // the video is 12.5 s
  await refused({ creator: { [A.tt]: { ok: false, status: 502, error: "TikTok creator info failed: 500" } } }, c({}), /TikTok creator info failed/);
  await refused({ creator: { [A.tt]: new Error("refresh failed") } }, c({}), /couldn't load/i);
  // Comments the account turned off stay off whatever was chosen.
  const db = one();
  await approve(db, c({ allow_comments: true, allow_duet: true }), { creator: { [A.tt]: { comment_disabled: true } } });
  assert.deepEqual([db.tables.scheduled_posts[0].tiktok_settings.allow_comments, db.tables.scheduled_posts[0].tiktok_settings.allow_duet], [false, true]);
});

test("two TikTok rows get their own choices and their own creator info", async () => {
  const db = db0([r(2, A.tt, "tiktok", { needs_choices: ["tiktok"] }), r(6, A.tt2, "tiktok", { needs_choices: ["tiktok"] })]);
  await approve(db, {
    [id(2002)]: { tiktok: { ...tiktok, privacy_level: "PUBLIC_TO_EVERYONE" } },
    [id(2006)]: { tiktok: { ...tiktok, privacy_level: "SELF_ONLY", commercial: false, brand_organic: false, allow_stitch: true } } },
  { creator: { [A.tt2]: { stitch_disabled: true } } });
  assert.deepEqual(db.tables.scheduled_posts.map((x) => [x.tiktok_settings.privacy_level, x.privacy_status, x.tiktok_settings.brand_organic_toggle, x.tiktok_settings.allow_stitch]),
    [["PUBLIC_TO_EVERYONE", "PUBLIC_TO_EVERYONE", true, false], ["SELF_ONLY", "SELF_ONLY", false, false]]);
});

test("a Pinterest board must be one of that account's boards", async () => {
  const db = db0([r(4, A.pin, "pinterest", { needs_choices: ["board_id"] })]);
  await assert.rejects(approve(db, { [id(2004)]: { pinterest: { board_id: "999" } } }), (e) => e.code === "validation_failed" && /board/.test(e.message));
  await assert.rejects(approve(db, { [id(2004)]: { pinterest: { board_id: "555" } } }, { boards: { [A.pin]: { ok: false, status: 502, error: "x" } } }),
    (e) => e.code === "validation_failed" && /couldn't check/i.test(e.message));
  assert.equal(db.tables.scheduled_posts[0].status, "pending_approval");
});

test("approving after the time passed moves it to now; a future time is kept", async () => {
  const db = db0([r(1, A.bsky, "bluesky", { scheduled_for: iso(NOW - 2 * HOUR) }), r(5, A.ig, "instagram")]);
  const out = await approve(db);
  assert.deepEqual(db.tables.scheduled_posts.map((x) => x.scheduled_for), [iso(NOW), iso(NOW + HOUR)]);
  assert.deepEqual(out.scheduled_for, { [id(2001)]: iso(NOW), [id(2005)]: iso(NOW + HOUR) });
});

test("only the approver's pending rows: a scheduled sibling and a teammate's pending row are untouched", async () => {
  const db = db0([r(1, A.bsky, "bluesky"), r(5, A.ig, "instagram", { status: "scheduled", approved_at: null }), r(6, A.mateBsky, "bluesky", { user_id: U.mate })]);
  const out = await approve(db);
  assert.deepEqual(out.approved, [id(2001)]);
  assert.deepEqual(db.tables.scheduled_posts.map((x) => [x.status, x.approved_at ?? null]), [["scheduled", iso(NOW)], ["scheduled", null], ["pending_approval", null]]);
  // The teammate can't approve the owner's rows, and the owner can't approve the teammate's.
  const db2 = db0(group());
  await assert.rejects(approve(db2, allChoices, { web: webActor({ userId: U.mate, role: "member" }) }), code("group_not_found"));
  const db3 = db0([r(6, A.mateBsky, "bluesky", { user_id: U.mate })]);
  const v3 = svc(db3);
  await assert.rejects(v3.approveGroup(webActor(), G, { content_version: "0".repeat(32), choices: {} }), code("group_not_found"));
  assert.equal(db3.tables.scheduled_posts[0].status, "pending_approval");
});

test("a post that failed and was sent back to approval by a retry is approvable", async () => {
  const db = db0([r(5, A.ig, "instagram", { group_id: G, last_error: null, approved_at: null, posted_at: null, scheduled_for: iso(NOW - 10 * 60_000) })]);
  const out = await approve(db);
  assert.deepEqual([out.approved, db.tables.scheduled_posts[0].status, db.tables.scheduled_posts[0].scheduled_for], [[id(2005)], "scheduled", iso(NOW)]);
});

test("caps are re-checked at the approved time, not counting a row against itself", async () => {
  const full = Array.from({ length: 49 }, (_, n) => ({ id: id(2100 + n), team_id: T.team, platform_account_id: A.bsky, status: "posted", scheduled_for: iso(NOW - (n + 1) * 60_000) }));
  const db = db0([r(1, A.bsky, "bluesky", { scheduled_for: iso(NOW - HOUR) }), ...full]);
  await approve(db); // 49 + itself excluded → allowed
  // r1 at NOW+1h: [NOW−23h, NOW+1h] holds the 49 posted rows plus one scheduled at NOW+30min = 50 → over the cap.
  const db2 = db0([r(1, A.bsky, "bluesky"), ...full, { id: id(2199), team_id: T.team, platform_account_id: A.bsky, status: "scheduled", scheduled_for: iso(NOW + 30 * 60_000) }]);
  await assert.rejects(approve(db2), code("cap_reached", 409));
  assert.equal(db2.tables.scheduled_posts[0].status, "pending_approval");
});

test("rows approved together count against each other at their new times", async () => {
  // 49 posted in the last hour; two rows of this group on the same account, one moved to now: the
  // later one sees 49 + the other = 50 within 24 hours → over (each row alone would fit).
  const full = Array.from({ length: 49 }, (_, n) => ({ id: id(2100 + n), team_id: T.team, platform_account_id: A.bsky, status: "posted", scheduled_for: iso(NOW - (n + 1) * 60_000) }));
  const db = db0([r(1, A.bsky, "bluesky", { scheduled_for: iso(NOW - HOUR) }), r(8, A.bsky, "bluesky", { scheduled_for: iso(NOW + 2 * HOUR) }), ...full]);
  await assert.rejects(approve(db), code("cap_reached"));
  assert.ok(db.tables.scheduled_posts.slice(0, 2).every((x) => x.status === "pending_approval"));
  // With 48 posted both fit: 48 + 2 = 50, the cap.
  const db2 = db0([r(1, A.bsky, "bluesky", { scheduled_for: iso(NOW - HOUR) }), r(8, A.bsky, "bluesky", { scheduled_for: iso(NOW + 2 * HOUR) }), ...full.slice(1)]);
  assert.equal((await approve(db2)).approved.length, 2);
});

test("YouTube's daily limits are re-checked at approval, for the day each post goes out; a website post is never refused", async () => {
  const made = (n, over = {}) => Array.from({ length: n }, (_, i) => ({ id: id(2300 + i), team_id: T.otherTeam, provider: "youtube", source: "api", status: "scheduled", created_at: iso(NOW - HOUR), scheduled_for: iso(NOW + 2 * HOUR), platform_account_id: id(500 + i), ...over }));
  const choice = { [id(2003)]: { youtube: { privacy_status: "private", made_for_kids: false } } };
  const yt = (over) => r(3, A.yt, "youtube", { title: "T", ...over });
  await approve(db0([yt(), ...made(39)]), choice);
  const shared = (e) => e.code === "cap_reached" && e.details.scope === "project_youtube" && e.details.count === undefined && e.details.limit === undefined;
  await assert.rejects(approve(db0([yt(), ...made(40)]), choice), shared);
  await approve(db0([yt(), ...made(40, { scheduled_for: iso(NOW + 48 * HOUR) })]), choice); // another day
  await approve(db0([yt(), ...made(60, { status: "pending_approval" })]), choice); // drafts use nothing
  await assert.rejects(approve(db0([yt(), ...made(90, { source: "web" })]), choice), shared, "the website's uploads count");
  await approve(db0([yt({ source: "web" }), ...made(90, { source: "web" })]), choice);
  await assert.rejects(approve(db0([yt(), ...made(5, { team_id: T.team })]), choice), (e) => e.code === "cap_reached" && e.details.scope === "team_youtube");
});

test("X: one X account per group, and not the same video on another X account; never revealing the other post", async () => {
  const two = db0([r(1, A.x1, "x"), r(2, A.x2, "x")]);
  await assert.rejects(approve(two), (e) => e.code === "validation_failed" && /one X account/.test(e.message));
  const elsewhere = { ...r(9, A.x2, "x", { user_id: U.mate }), group_id: id(2998), status: "scheduled" };
  const db = db0([r(1, A.x1, "x"), elsewhere]);
  await assert.rejects(approve(db), (e) => e.code === "validation_failed" && /another X account/.test(e.message) && !e.message.includes(id(2009)) && !JSON.stringify(e.details).includes(id(2009)));
  assert.equal(db.tables.scheduled_posts[0].status, "pending_approval");
});

test("a row that would fail as it stands is refused with the reason", async () => {
  const db = db0([r(3, A.yt, "youtube", { title: " ", needs_choices: [], youtube_settings: { made_for_kids: false } })]);
  await assert.rejects(approve(db), (e) => e.code === "validation_failed" && /YouTube needs a title/.test(e.message));
});

test("a platform switched off since creation can't be approved", async () => {
  const db = db0([r(3, A.yt, "youtube", { title: "T" })]);
  const v = await view(db);
  await assert.rejects(approver(db, { env: ENV }).approveGroup(webActor(), G, { content_version: v.content_version, choices: {} }), code("platform_disabled", 403));
  assert.equal(db.tables.scheduled_posts[0].status, "pending_approval");
});

test("approve route: parses the body, answers the envelope", async () => {
  const db = db0([r(1, A.bsky, "bluesky")]);
  const v = await view(db);
  const route = loadService("src/app/api/approvals/[groupId]/approve/route.ts", db, { env: PREVIEW,
    mocks: { "@/lib/teamAuth": teamAuthAs({ userId: U.me, teamId: T.team, role: "owner" }), ...platformMocks().mocks } });
  const bad = await callRoute(route.POST, { method: "POST", params: { groupId: G }, body: { content_version: v.content_version, choices: {}, status: "scheduled" } });
  assert.deepEqual([bad.status, bad.body.error.code], [400, "validation_failed"]);
  const ok = await callRoute(route.POST, { method: "POST", params: { groupId: G }, body: { content_version: v.content_version } });
  assert.deepEqual([ok.status, ok.body.data.approved], [200, [id(2001)]]);
  const again = await callRoute(route.POST, { method: "POST", params: { groupId: G }, body: { content_version: v.content_version } });
  assert.deepEqual([again.status, again.body.error.code], [404, "group_not_found"]);
});

// ---- Fix round 1 ----

const upRow = (db) => db.tables.uploads.find((u) => u.id === UP.ready);

test("the video must be usable at approval: deleted or still rendering is refused", async () => {
  for (const [change, expected] of [[{ storage_deleted: true }, "upload_deleted"], [{ render_status: "rendering", render_started_at: iso(NOW - 60_000) }, "upload_not_ready"], [{ render_status: "failed" }, "upload_deleted"]]) {
    const db = db0([r(1, A.bsky, "bluesky")]);
    Object.assign(upRow(db), change);
    await assert.rejects(approve(db), code(expected), JSON.stringify(change));
    assert.equal(db.tables.scheduled_posts[0].status, "pending_approval");
  }
});

test("the view says why there is no preview", async () => {
  for (const [change, reason] of [[{ render_status: "rendering" }, "rendering"], [{ storage_deleted: true }, "deleted"], [null, "missing"]]) {
    const db = db0([r(1, A.bsky, "bluesky")]);
    if (change) Object.assign(upRow(db), change);
    else db.tables.uploads = db.tables.uploads.filter((u) => u.id !== UP.ready);
    const v = await view(db);
    assert.deepEqual([v.upload.preview_url, v.upload.preview_unavailable], [null, reason]);
  }
  assert.equal((await view(db0([r(1, A.bsky, "bluesky")]))).upload.preview_unavailable, null);
});

test("a re-rendered or replaced video, or a changed cover, after the page loaded is content_changed", async () => {
  for (const [table, change] of [["uploads", { render_job_id: id(77) }], ["uploads", { file_size: 9_999_999 }], ["uploads", { file_path: `${T.team}/clip-new.mp4` }], ["posts", { thumbnail_path: `${T.team}/thumb-2.jpg` }]]) {
    const db = db0([r(1, A.bsky, "bluesky", { thumbnail_path: `${T.team}/thumb-1.jpg` })]);
    const v = await view(db);
    Object.assign(table === "uploads" ? upRow(db) : db.tables.scheduled_posts[0], change);
    await assert.rejects(approver(db).approveGroup(webActor(), G, { content_version: v.content_version, choices: {} }), code("content_changed", 409), JSON.stringify(change));
    assert.equal(db.tables.scheduled_posts[0].status, "pending_approval");
  }
});

test("each row's cover is shown through a short-lived signed URL, only from the team's own storage", async () => {
  const db = db0([r(1, A.bsky, "bluesky", { thumbnail_path: `${T.team}/thumb-1.jpg` }), r(5, A.ig, "instagram", { thumbnail_path: `${T.otherTeam}/theirs.jpg` }), r(8, A.fb, "facebook")]);
  const v = await view(db);
  assert.deepEqual(v.rows.map((x) => x.cover_url), [`https://supabase.test/signed/clips/${T.team}/thumb-1.jpg?expires=900`, null, null]);
});

test("denied attempts are logged at most 10 times an hour per user; the answer is the same", async () => {
  const db = db0(group());
  const mate = webActor({ userId: U.mate, role: "member" });
  for (let i = 0; i < 11; i++) await assert.rejects(svc(db).getApprovalView(mate, G), code("group_not_found", 404));
  assert.equal(db.tables.api_audit_log.filter((x) => x.action === "approval_denied").length, 10);
});

test("TikTok's max duration uses a probe when the upload's length is unknown; a probe that fails allows", async () => {
  const demo = new Uint8Array(fs.readFileSync(path.join(root, "public/clipdash-demo.mp4"))); // 8 s
  const filePath = `${T.team}/clip-41.mp4`;
  const tt = () => [r(2, A.tt, "tiktok", { needs_choices: ["tiktok"] })];
  const choice = { [id(2002)]: { tiktok } };
  const db = db0(tt(), {}, { objects: { [`clips/${filePath}`]: { bytes: demo, contentType: "video/mp4" } } });
  Object.assign(upRow(db), { duration_seconds: null, file_size: demo.length });
  await assert.rejects(approve(db, choice, { creator: { [A.tt]: { max_video_post_duration_sec: 5 } } }), (e) => e.code === "validation_failed" && /maximum duration of 5s/.test(e.message));
  assert.equal(upRow(db).duration_seconds, 8, "the probed length is stored");
  // No file to read: the length stays unknown and the approval goes ahead.
  const db2 = db0(tt());
  Object.assign(upRow(db2), { duration_seconds: null });
  await approve(db2, choice, { creator: { [A.tt]: { max_video_post_duration_sec: 5 } } });
  assert.deepEqual([db2.tables.scheduled_posts[0].status, upRow(db2).duration_seconds], ["scheduled", null]);
});

test("numeric upload columns arrive as strings from PostgREST and are read as numbers", async () => {
  const db = db0([r(1, A.bsky, "bluesky")]);
  Object.assign(upRow(db), { duration_seconds: "12.5", file_size: "10000000" });
  assert.equal((await view(db)).upload.duration_seconds, 12.5);
});

test("rows pending for more than 7 days, or without pending_since, are not approvable", async () => {
  for (const since of [iso(NOW - 7 * 24 * HOUR - 1000), null]) {
    const db = db0([r(1, A.bsky, "bluesky", { pending_since: since })]);
    await assert.rejects(svc(db).getApprovalView(webActor(), G), code("group_not_found"), String(since));
    await assert.rejects(approver(db).approveGroup(webActor(), G, { content_version: "0".repeat(32), choices: {} }), code("group_not_found"));
    await assert.rejects(svc(db).rejectGroup(webActor(), G), code("group_not_found"));
  }
  assert.equal((await view(db0([r(1, A.bsky, "bluesky", { pending_since: iso(NOW - 7 * 24 * HOUR + 60_000) })]))).rows.length, 1);
});

test("a duplicate of the same video on the same account is refused at approval; a row never matches itself", async () => {
  const other = { ...r(9, A.bsky, "bluesky"), group_id: id(2998), status: "scheduled" };
  const db = db0([r(1, A.bsky, "bluesky"), other]);
  await assert.rejects(approve(db), code("duplicate_post", 409));
  const failed = db0([r(1, A.bsky, "bluesky"), { ...other, status: "failed" }]);
  assert.equal((await approve(failed)).approved.length, 1);
});

test("a Pinterest board sent by the API is a suggestion with its name; the person confirms or changes it", async () => {
  const stored = () => db0([r(4, A.pin, "pinterest", { needs_choices: [], pinterest_settings: { board_id: "555", board_section_id: "7", link: "https://example.test" } })]);
  const v = plain(await approver(stored()).getApprovalView(webActor(), G));
  assert.deepEqual([v.rows[0].needs, v.rows[0].suggested], [["board_id"], { board: { id: "555", name: "Ideas" } }]);
  await assert.rejects(approve(stored()), (e) => e.code === "choices_missing" && /board/.test(e.message));
  const same = stored();
  await approve(same, { [id(2004)]: { pinterest: { board_id: "555" } } });
  assert.deepEqual(same.tables.scheduled_posts[0].pinterest_settings, { board_id: "555", board_section_id: "7", link: "https://example.test" });
  // Another board: the section belonged to the first one.
  const other = stored();
  await approve(other, { [id(2004)]: { pinterest: { board_id: "777" } } }, { boards: { [A.pin]: { boards: [{ id: "555", name: "Ideas" }, { id: "777", name: "Mine" }] } } });
  assert.deepEqual(other.tables.scheduled_posts[0].pinterest_settings, { board_id: "777", link: "https://example.test" });
});

test("a boards lookup that throws is a clear refusal, not a 500", async () => {
  const db = db0([r(4, A.pin, "pinterest", { needs_choices: ["board_id"] })]);
  const v = await view(db);
  const s = svc(db, PREVIEW, { ...platformMocks().mocks, "@/lib/pinterestBoardLookup": { findPinterestBoard: async () => { throw new SyntaxError("Unexpected token <"); } } });
  await assert.rejects(s.approveGroup(webActor(), G, { content_version: v.content_version, choices: { [id(2004)]: { pinterest: { board_id: "555" } } } }),
    (e) => e.code === "validation_failed" && /We couldn't check that board right now\. Try again\./.test(e.message));
});

test("the RPC gets each row's account, so a row moved to another account is not approved", async () => {
  const db = db0([r(1, A.bsky, "bluesky")]);
  await approve(db);
  const call = db.calls.find((c) => c.table === "rpc:api_approve_rows").args[0][1];
  assert.equal(call.p_rows[0].platform_account_id, A.bsky);
});

// ---- Fix round 2: duplicates at approval count only posts made after the approved one ----

test("a post created with allow_duplicate over an existing scheduled post is approvable", async () => {
  const existing = { ...r(9, A.bsky, "bluesky"), group_id: id(2998), status: "scheduled", source: null, created_at: iso(NOW - 3 * HOUR) };
  const db = db0([existing]);
  const posts = loadService("src/lib/services/posts.ts", db, { env: PREVIEW });
  const body = { upload_id: UP.ready, caption: "Again", targets: [{ account_id: A.bsky }], schedule: { type: "at", at: iso(NOW + 2 * HOUR) } };
  await assert.rejects(posts.createPost(testActor(), body), code("duplicate_post"), "creation's own check is unchanged");
  const created = plain(await posts.createPost(testActor(), { ...body, allow_duplicate: true }));
  assert.equal(created.group.status, "pending_approval");
  const gid = created.group.group_id;
  const s = approver(db);
  const v = plain(await s.getApprovalView(webActor(), gid));
  const out = plain(await s.approveGroup(webActor(), gid, { content_version: v.content_version, choices: {} }));
  assert.deepEqual(out.approved, [created.group.posts[0].id]);
});

test("a duplicate scheduled after the pending post was created still refuses the approval; one created at the same instant does not", async () => {
  const later = { ...r(9, A.bsky, "bluesky"), group_id: id(2998), status: "scheduled", source: null, created_at: iso(NOW - 10 * 60_000) };
  const db = db0([r(1, A.bsky, "bluesky"), later]);
  await assert.rejects(approve(db), code("duplicate_post", 409));
  assert.equal(db.tables.scheduled_posts[0].status, "pending_approval");
  const tie = db0([r(1, A.bsky, "bluesky"), { ...later, created_at: r(1, A.bsky, "bluesky").created_at }]);
  assert.equal((await approve(tie)).approved.length, 1);
});

// ---- Fix round 3 ----

test("board lookup for validation pages through the account's boards, as far as the picker does, and only for the user's own account", async () => {
  const db = makeDb();
  db.tables.platform_accounts.push({ id: id(34), provider: "pinterest", user_id: U.mate, team_id: T.team, access_token: "MATE-TOKEN" });
  const urls = [];
  const pages = (count, foundOn) => async (url) => {
    urls.push(url);
    const n = urls.length;
    const items = [{ id: n === foundOn ? "4242" : `${n}00`, name: `Board ${n}` }];
    return Response.json({ items, bookmark: n < count ? `bm${n}` : null });
  };
  const lib = (fetch) => loadTs("src/lib/pinterestBoardLookup.ts", { mocks: { "@/lib/supabaseAdmin": { supabaseAdmin: db.client } }, fetch });
  const scope = { teamId: T.team, accountId: A.pin, userId: U.me };
  assert.deepEqual(plain(await lib(pages(3, 2)).findPinterestBoard(scope, "4242")), { ok: true, board: { id: "4242", name: "Board 2" } });
  assert.deepEqual(urls, ["https://api.pinterest.com/v5/boards?page_size=250", "https://api.pinterest.com/v5/boards?page_size=250&bookmark=bm1"]);
  urls.length = 0;
  assert.deepEqual(plain(await lib(pages(99, 0)).findPinterestBoard(scope, "4242")), { ok: true, board: null });
  assert.equal(urls.length, 4, "bounded at 4 pages (1,000 boards), as the picker");
  // A teammate's Pinterest account by id: not found, and its token is never used.
  urls.length = 0;
  assert.equal((await lib(pages(1, 1)).findPinterestBoard({ ...scope, accountId: id(34) }, "4242")).ok, false);
  assert.equal(urls.length, 0);
  const failed = await lib(async () => { throw new DOMException("timed out", "TimeoutError"); }).findPinterestBoard(scope, "4242");
  assert.equal(failed.ok, false);
});

test("a suggested board the account no longer has, or that can't be looked up, is no suggestion", async () => {
  const db = db0([r(4, A.pin, "pinterest", { needs_choices: [], pinterest_settings: { board_id: "999", ai_generated: true } })]);
  const s = approver(db);
  const v = plain(await s.getApprovalView(webActor(), G));
  assert.deepEqual([v.rows[0].needs, v.rows[0].suggested], [["board_id"], {}]);
  await assert.rejects(s.approveGroup(webActor(), G, { content_version: v.content_version, choices: { [id(2004)]: { pinterest: { board_id: "999" } } } }), code("validation_failed"));
  await s.approveGroup(webActor(), G, { content_version: v.content_version, choices: { [id(2004)]: { pinterest: { board_id: "555" } } } });
  assert.deepEqual(db.tables.scheduled_posts[0].pinterest_settings, { board_id: "555", ai_generated: true });
  // The view's lookup never fails the view.
  const down = svc(db0([r(4, A.pin, "pinterest", { pinterest_settings: { board_id: "555" } })]), PREVIEW,
    { ...platformMocks().mocks, "@/lib/pinterestBoardLookup": { findPinterestBoard: async () => { throw new Error("hung up"); } } });
  assert.deepEqual(plain(await down.getApprovalView(webActor(), G)).rows[0].suggested, {});
});

test("a cover that can't be shown blocks approval", async () => {
  const db = db0([r(1, A.bsky, "bluesky", { thumbnail_path: `${T.otherTeam}/theirs.jpg` }), r(5, A.ig, "instagram", { thumbnail_path: `${T.team}/ok.jpg` }), r(8, A.fb, "facebook")]);
  const v = await view(db);
  assert.deepEqual(v.rows.map((x) => x.cover_unavailable), [true, false, false]);
  await assert.rejects(approver(db).approveGroup(webActor(), G, { content_version: v.content_version, choices: {} }),
    (e) => e.code === "validation_failed" && /cover image can't be shown/.test(e.message));
  assert.ok(db.tables.scheduled_posts.every((x) => x.status === "pending_approval"));
});
