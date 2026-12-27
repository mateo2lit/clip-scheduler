// Run: node --test scripts/test-api-v1-posts-create.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { callRoute } from "./harness.mjs";
import { makeDb, loadService, emailMock, testActor, plain, T, U, A, UP, KEY, NOW, HOUR, iso, id, ENV } from "./apiFixtures.mjs";

const PREVIEW = { ...ENV, API_PREVIEW_TEAM_IDS: T.team };
const posts = (db, { env = ENV, emails = emailMock() } = {}) => loadService("src/lib/services/posts.ts", db, { env, emails });
const body = (over = {}) => ({ upload_id: UP.ready, caption: "Hello", targets: [{ account_id: A.bsky }], schedule: { type: "now" }, ...over });
const create = async (db, actor, b, opts) => plain(await posts(db, opts).createPost(actor, b));
const rejects = (p, code) => assert.rejects(p, (e) => e.code === code);
const actorMock = (db, actor) => ({ "@/lib/auth/actor": { ...loadService("src/lib/auth/actor.ts", db), resolveActor: async () => actor } });

test("Bluesky with an auto key is scheduled at once, with no approval and no email", async () => {
  const db = makeDb(); const emails = emailMock();
  const { group } = await create(db, testActor({ mode: "auto" }), body(), { emails });
  assert.deepEqual([group.status, group.approval_url, group.approval_required], ["scheduled", null, false]);
  const r = db.tables.scheduled_posts[0];
  assert.deepEqual([r.user_id, r.team_id, r.upload_id, r.provider, r.platform_account_id, r.status, r.pending_since ?? null, r.source, r.created_by_key_id, r.title, r.description, r.scheduled_for],
    [U.me, T.team, UP.ready, "bluesky", A.bsky, "scheduled", null, "api", KEY.mine, "", "Hello", iso(NOW)]);
  assert.deepEqual(r.needs_choices, []);
  assert.equal(emails.sent.length, 0);
});

test("the same post with a prepare key waits for approval and emails once", async () => {
  const db = makeDb(); const emails = emailMock();
  const { group } = await create(db, testActor(), body(), { emails });
  assert.equal(group.status, "pending_approval");
  assert.equal(group.approval_required, true);
  assert.equal(group.approval_url, `https://clipdash.test/approve/${group.group_id}`);
  assert.equal(db.tables.scheduled_posts[0].pending_since, iso(NOW));
  assert.deepEqual(emails.sent.map((m) => m.name), ["sendApprovalNeededEmail"]);
  assert.ok(group.posts[0].warnings.some((w) => /"prepare"/.test(w)));
  const log = db.tables.api_audit_log.at(-1);
  assert.deepEqual([log.action, log.target_type, log.target_id, log.key_id, log.detail], ["post_created", "post_group", group.group_id, KEY.mine, "1 post, pending_approval"]);
});

test("all or nothing: one approval-only target makes the whole group pending", async () => {
  const db = makeDb();
  const { group } = await create(db, testActor({ mode: "auto" }), body({ targets: [{ account_id: A.bsky }, { account_id: A.ig }] }));
  assert.deepEqual(group.posts.map((p) => p.status), ["pending_approval", "pending_approval"]);
  assert.equal(new Set(db.tables.scheduled_posts.map((r) => r.group_id)).size, 1);
  assert.ok(group.posts[0].warnings.some((w) => /approved as a whole/.test(w)));
  // One multi-row insert, so a failure can never leave half a group behind.
  const inserts = db.calls.filter((q) => q.table === "scheduled_posts" && q.op === "insert");
  assert.deepEqual(inserts.map((q) => q.values.length), [2]);
});

test("an account outside the key's allow-list is refused; isAutoEligible checks the set, the modes and the choices", async () => {
  await rejects(posts(makeDb()).createPost(testActor({ mode: "auto", allowedAccountIds: [A.ig] }), body()), "account_not_allowed");
  const s = posts(makeDb());
  const bsky = { id: A.bsky, provider: "bluesky" };
  assert.equal(s.isAutoEligible(testActor({ mode: "auto" }), bsky, []), true);
  assert.equal(s.isAutoEligible(testActor({ mode: "auto", allowedAccountIds: [A.ig] }), bsky, []), false);
  assert.equal(s.isAutoEligible(testActor(), bsky, []), false);
  assert.equal(s.isAutoEligible(testActor({ mode: "auto" }), bsky, ["board_id"]), false);
  assert.equal(s.isAutoEligible(testActor({ mode: "auto" }), { id: A.ig, provider: "instagram" }, []), false);
  const tiktokAuto = posts(makeDb(), { env: { ...PREVIEW, API_PUBLISH_MODE_PREVIEW: "tiktok=auto" } });
  assert.equal(tiktokAuto.isAutoEligible(testActor({ mode: "auto" }), { id: A.tt, provider: "tiktok" }, []), false);
});

test("field mapping: per-target caption and title, settings column, AI label, no title placeholder in merged captions", async () => {
  const db = makeDb();
  await create(db, testActor(), body({ title: "Launch", ai_generated: true, targets: [
    { account_id: A.ig, caption: "IG text", settings: { ig_type: "reel", first_comment: "#tags" } },
    { account_id: A.fb },
  ] }));
  const [ig, fb] = db.tables.scheduled_posts;
  assert.deepEqual([ig.description, ig.title, ig.instagram_settings], ["IG text", "Launch", { ig_type: "reel", first_comment: "#tags", ai_generated: true }]);
  assert.deepEqual([fb.description, fb.title, fb.facebook_settings, fb.privacy_status], ["Hello", "Launch", undefined, "private"]);
  for (const r of [ig, fb]) assert.ok(!Object.keys(r).some((k) => k.endsWith("_settings") && /override/.test(JSON.stringify(r[k]))));
  const db2 = makeDb();
  await create(db2, testActor(), body({ targets: [{ account_id: A.ig }, { account_id: A.fb }] }));
  assert.deepEqual(db2.tables.scheduled_posts.map((r) => r.title), ["", ""]);
  // Instagram's type defaults to a Reel, as in the composer.
  assert.deepEqual(db2.tables.scheduled_posts[0].instagram_settings, { ig_type: "reel" });
});

test("LinkedIn: without a title the caption goes in the title column, so only the caption is published", async () => {
  const db = makeDb();
  await create(db, testActor(), body({ targets: [{ account_id: A.li }] }), { env: PREVIEW });
  assert.deepEqual([db.tables.scheduled_posts[0].title, db.tables.scheduled_posts[0].description], ["Hello", ""]);
  const db2 = makeDb();
  await create(db2, testActor(), body({ targets: [{ account_id: A.li, title: "Big news" }] }), { env: PREVIEW });
  assert.deepEqual([db2.tables.scheduled_posts[0].title, db2.tables.scheduled_posts[0].description], ["Big news", "Hello"]);
  await assert.rejects(posts(makeDb(), { env: PREVIEW }).createPost(testActor(), body({ caption: "", targets: [{ account_id: A.li }] })),
    (e) => e.code === "validation_failed" && /targets\.0\.caption/.test(e.message));
});

test("Instagram Story: the caption is accepted with a warning that a Story shows none", async () => {
  const db = makeDb();
  const { group } = await create(db, testActor(), body({ caption: "a".repeat(3000), targets: [{ account_id: A.ig, settings: { ig_type: "story" } }] }));
  assert.equal(db.tables.scheduled_posts.length, 1);
  assert.ok(group.posts[0].warnings.some((w) => /Story/.test(w)));
  const v = plain(await posts(makeDb()).validatePost(testActor(), body({ targets: [{ account_id: A.ig, settings: { ig_type: "story" } }] })));
  assert.deepEqual(v.targets[0].errors, []);
  assert.ok(v.targets[0].warnings.some((w) => /Story/.test(w)));
});

test("YouTube: privacy goes to the column; missing choices are left for the approval page; a title is required", async () => {
  const db = makeDb();
  await create(db, testActor(), body({ title: "Launch", targets: [{ account_id: A.yt, settings: { privacy_status: "unlisted", made_for_kids: false, is_short: true } }] }), { env: PREVIEW });
  const yt = db.tables.scheduled_posts[0];
  assert.deepEqual([yt.privacy_status, yt.youtube_settings, yt.needs_choices, yt.title], ["unlisted", { made_for_kids: false, is_short: true }, [], "Launch"]);
  const db2 = makeDb();
  await create(db2, testActor(), body({ targets: [{ account_id: A.yt, title: "Clip" }] }), { env: PREVIEW });
  assert.deepEqual([db2.tables.scheduled_posts[0].privacy_status, db2.tables.scheduled_posts[0].needs_choices], ["private", ["privacy_status", "made_for_kids"]]);
  const db3 = makeDb();
  await assert.rejects(posts(db3, { env: PREVIEW }).createPost(testActor(), body({ targets: [{ account_id: A.bsky }, { account_id: A.yt, title: "  " }] })),
    (e) => e.code === "validation_failed" && /targets\.1\.title/.test(e.message) && /YouTube/.test(e.message));
  assert.equal(db3.tables.scheduled_posts.length, 0);
});

test("TikTok: always needs the approval page; its choices are refused from the API", async () => {
  const db = makeDb();
  await create(db, testActor({ mode: "auto" }), body({ ai_generated: true, targets: [{ account_id: A.tt, settings: { cover_timestamp_ms: 1500 } }] }), { env: PREVIEW });
  const tt = db.tables.scheduled_posts[0];
  assert.deepEqual([tt.status, tt.needs_choices, tt.title, tt.tiktok_settings], ["pending_approval", ["tiktok"], "", { cover_timestamp_ms: 1500, aigc_disclosure: true }]);
  const db2 = makeDb();
  await assert.rejects(posts(db2, { env: PREVIEW }).createPost(testActor(), body({ targets: [{ account_id: A.tt, settings: { privacy_level: "SELF_ONLY", brand_content_toggle: true } }] })),
    (e) => e.code === "tiktok_choices_made_at_approval" && /privacy_level, brand_content_toggle/.test(e.message));
  assert.equal(db2.tables.scheduled_posts.length, 0);
});

test("Pinterest without a board leaves the board to the approval page", async () => {
  const db = makeDb();
  await create(db, testActor(), body({ targets: [{ account_id: A.pin }, { account_id: A.pin2, settings: { board_id: "123" } }] }), { env: PREVIEW });
  assert.deepEqual(db.tables.scheduled_posts.map((r) => r.needs_choices), [["board_id"], []]);
  assert.deepEqual(db.tables.scheduled_posts.map((r) => r.status), ["pending_approval", "pending_approval"]);
});

test("second X account: refused in one call and across groups, even with allow_duplicate", async () => {
  await assert.rejects(posts(makeDb()).createPost(testActor(), body({ targets: [{ account_id: A.x1 }, { account_id: A.x2 }] })),
    (e) => e.code === "validation_failed" && /one X account at a time/.test(e.message));
  const db = makeDb({ scheduled_posts: [{ id: id(1100), team_id: T.team, user_id: U.me, upload_id: UP.ready, provider: "x", platform_account_id: A.x1, status: "scheduled", scheduled_for: iso(NOW + HOUR) }] });
  await assert.rejects(posts(db).createPost(testActor(), body({ allow_duplicate: true, targets: [{ account_id: A.x2 }] })),
    (e) => e.code === "x_duplicate_across_accounts" && !("existing_post_id" in e.details) && !e.message.includes(id(1100)),
    "the other post may be on a teammate's account: its id is not shown");
  // An X post whose account was disconnected (platform_account_id null) still counts.
  const orphan = makeDb({ scheduled_posts: [{ id: id(1101), team_id: T.team, user_id: U.me, upload_id: UP.ready, provider: "x", platform_account_id: null, status: "posted", scheduled_for: iso(NOW - HOUR) }] });
  await rejects(posts(orphan).createPost(testActor(), body({ targets: [{ account_id: A.x1 }] })), "x_duplicate_across_accounts");
});

test("a retried create without a key gets duplicate_post naming the first post; allow_duplicate and failed rows pass", async () => {
  const db = makeDb();
  const first = await create(db, testActor(), body());
  await assert.rejects(posts(db).createPost(testActor(), body()),
    (e) => e.code === "duplicate_post" && e.details.existing_post_id === first.group.posts[0].id && /"allow_duplicate": true/.test(e.message));
  await posts(db).createPost(testActor(), body({ allow_duplicate: true }));
  db.tables.scheduled_posts.forEach((r) => { r.status = "failed"; });
  await posts(db).createPost(testActor(), body());
});

test("ownership: teammates', foreign and disabled-platform accounts; other teams' and deleted uploads; unfinished tickets", async () => {
  const s = posts(makeDb({
    // filename and content_type are NOT NULL in the real table.
    upload_tickets: [{ id: id(1200), team_id: T.team, user_id: U.me, status: "pending", filename: "clip.mp4", content_type: "video/mp4", declared_size: 5, created_at: iso(NOW) }],
    uploads: [{ id: id(1201), team_id: T.team, user_id: U.me, file_path: "x.mp4", file_size: 5, storage_deleted: false, render_status: "rendering", render_started_at: iso(NOW - 60_000), created_at: iso(NOW) }],
  }));
  await rejects(s.createPost(testActor(), body({ targets: [{ account_id: A.mateBsky }] })), "account_not_allowed");
  await rejects(s.createPost(testActor(), body({ targets: [{ account_id: A.foreignBsky }] })), "account_not_allowed");
  await rejects(s.createPost(testActor(), body({ targets: [{ account_id: A.yt }] })), "platform_disabled");
  await rejects(s.createPost(testActor(), body({ upload_id: UP.foreign })), "upload_not_found");
  await rejects(s.createPost(testActor(), body({ upload_id: UP.deleted })), "upload_deleted");
  await rejects(s.createPost(testActor(), body({ upload_id: id(1200) })), "upload_not_ready");
  await rejects(s.createPost(testActor(), body({ upload_id: id(1201) })), "upload_not_ready");
  await rejects(s.createPost(testActor({ mode: "read" }), body()), "forbidden_mode");
});

test("limits: account cap, 200 posts a day per key, caption length", async () => {
  const full = Array.from({ length: 50 }, (_, n) => ({ id: id(1300 + n), team_id: T.team, platform_account_id: A.bsky, status: "posted", scheduled_for: iso(NOW - (n + 1) * 60_000) }));
  const capped = makeDb({ scheduled_posts: full });
  await rejects(posts(capped).createPost(testActor(), body()), "cap_reached");
  assert.equal(capped.tables.scheduled_posts.length, 50);
  const db = makeDb();
  await db.client.rpc("api_rate_hit", { p_actor: `key:${KEY.mine}`, p_bucket: "posts", p_window_seconds: 86400, p_max: 200, p_cost: 200 });
  await assert.rejects(posts(db).createPost(testActor(), body()), (e) => e.code === "rate_limited" && /200 posts per day/.test(e.message));
  assert.equal(db.tables.scheduled_posts.length, 0);
  await assert.rejects(posts(makeDb()).createPost(testActor(), body({ caption: "a".repeat(281), targets: [{ account_id: A.x1 }] })),
    (e) => e.code === "caption_too_long" && e.details.limit === 280);
});

test("a future time is stored in UTC; the group is created once per Idempotency-Key through the route", async () => {
  const db = makeDb();
  await create(db, testActor(), body({ schedule: { type: "at", at: "2026-12-10T10:00:00-05:00" } }));
  assert.equal(db.tables.scheduled_posts[0].scheduled_for, "2026-12-10T15:00:00.000Z");
  const db2 = makeDb();
  const route = loadService("src/app/api/v1/posts/route.ts", db2, { mocks: actorMock(db2, testActor()) });
  const send = () => callRoute(route.POST, { method: "POST", headers: { "idempotency-key": "abc-123" }, body: body() });
  const [a, b] = [await send(), await send()];
  assert.deepEqual([a.status, b.status, a.headers.get("idempotent-replayed"), b.headers.get("idempotent-replayed")], [201, 201, null, "true"]);
  assert.equal(b.body.data.group_id, a.body.data.group_id);
  assert.equal(db2.tables.scheduled_posts.length, 1);
  const other = await callRoute(route.POST, { method: "POST", headers: { "idempotency-key": "abc-123" }, body: body({ caption: "Changed" }) });
  assert.deepEqual([other.status, other.body.error.code], [409, "idempotency_conflict"]);
  const blank = await callRoute(route.POST, { method: "POST", headers: { "idempotency-key": "   " }, body: body({ allow_duplicate: true }) });
  assert.deepEqual([blank.status, blank.body.error.code], [400, "validation_failed"]);
});

test("validate reports every target's problems and writes nothing; read keys may validate", async () => {
  const db = makeDb();
  const v = plain(await posts(db).validatePost(testActor({ mode: "read" }), body({ targets: [
    { account_id: A.mateBsky }, { account_id: A.x1, settings: { reply_settings: "everyone" } }, { account_id: A.bsky },
  ] })));
  assert.equal(v.valid, false);
  assert.deepEqual(v.targets.map((t) => t.errors.map((e) => e.code)), [["account_not_allowed"], ["validation_failed"], []]);
  assert.equal(v.targets[1].errors[0].path, "targets.1.settings.reply_settings");
  assert.deepEqual([v.targets[2].posts_remaining, v.targets[2].published_text.caption, v.approval_required], [50, "Hello", true]);
  for (const old of ["will_need_approval", "posts_remaining_today"]) assert.ok(!(old in v), old);
  assert.ok(!("needs_approval_choices" in v.targets[0]));
  assert.deepEqual([v.targets[0].platform, v.targets[2].platform], [null, "bluesky"]);
  assert.equal(db.tables.scheduled_posts.length, 0);
  assert.equal(db.tables.api_audit_log.length, 0);
  assert.equal(db.calls.filter((q) => q.op === "rpc").length, 0);
});

test("validate: upload, schedule and choices problems, and a clean auto post", async () => {
  const db = makeDb();
  const bad = plain(await posts(db, { env: PREVIEW }).validatePost(testActor(), body({ upload_id: UP.deleted, schedule: { type: "at", at: iso(NOW - 2 * HOUR) },
    targets: [{ account_id: A.pin }, { account_id: A.yt }] })));
  assert.deepEqual(bad.errors.map((e) => [e.code, e.path]), [["upload_deleted", "upload_id"], ["validation_failed", "schedule.at"]]);
  assert.deepEqual(bad.targets.map((t) => t.needs_choices), [["board_id"], ["privacy_status", "made_for_kids"]]);
  assert.deepEqual(bad.targets[1].errors.map((e) => e.path), ["targets.1.title"]);
  const good = plain(await posts(db).validatePost(testActor({ mode: "auto" }), body()));
  assert.deepEqual([good.valid, good.approval_required, good.errors, good.targets[0].warnings], [true, false, [], []]);
});

test("the validate route takes read keys and is not a write", async () => {
  const db = makeDb();
  const route = loadService("src/app/api/v1/posts/validate/route.ts", db, { mocks: actorMock(db, testActor({ mode: "read" })) });
  const res = await callRoute(route.POST, { method: "POST", body: body() });
  assert.deepEqual([res.status, res.body.data.valid], [200, true]);
  const buckets = db.calls.filter((q) => q.op === "rpc").map((q) => q.args[0][1].p_bucket);
  assert.deepEqual(buckets, ["all"]);
  assert.equal(db.tables.scheduled_posts.length, 0);
});

test("YouTube's shared daily limit: refused for the day the post goes out, without saying how much is used", async () => {
  const rows = Array.from({ length: 40 }, (_, n) => ({ id: id(1400 + n), team_id: T.otherTeam, provider: "youtube", source: "api", status: "scheduled", created_at: iso(NOW - 90 * HOUR), scheduled_for: iso(NOW + 48 * HOUR) }));
  const make = (at) => posts(makeDb({ scheduled_posts: rows }), { env: PREVIEW }).createPost(testActor(), body({ title: "Launch", schedule: { type: "at", at }, targets: [{ account_id: A.yt, settings: { privacy_status: "private", made_for_kids: false } }] }));
  // Other teams' activity never reaches the caller: no count and no limit in the details.
  await assert.rejects(make(iso(NOW + 49 * HOUR)), (e) => e.code === "cap_reached" && JSON.stringify(Object.keys(e.details).sort()) === '["day","platform","scope"]'
    && e.details.scope === "project_youtube" && !/\b(40|90|100)\b/.test(e.message));
  assert.equal((await make(iso(NOW + 24 * HOUR))).group.status, "pending_approval", "another day has room");
});

test("a team can have 5 YouTube posts a day through the API, posts waiting for approval included", async () => {
  const target = { account_id: A.yt, settings: { privacy_status: "private", made_for_kids: false } };
  const mine = (n, over = {}) => ({ id: id(1400 + n), team_id: T.team, provider: "youtube", source: "mcp", status: "pending_approval", platform_account_id: id(1450 + n), created_at: iso(NOW - HOUR), scheduled_for: iso(NOW + HOUR), ...over });
  const five = Array.from({ length: 5 }, (_, n) => mine(n));
  const make = (rows) => posts(makeDb({ scheduled_posts: rows }), { env: PREVIEW }).createPost(testActor(), body({ title: "Launch", targets: [target] }));
  await assert.rejects(make(five), (e) => e.code === "cap_reached" && e.details.scope === "team_youtube" && /over 5 YouTube posts/.test(e.message));
  assert.equal((await make([...five.slice(1), mine(9, { source: "web", status: "scheduled" })])).group.posts.length, 1, "the website's own posts do not count for it");
});

// ---- Fix round 1 ----

test("another team's upload looks exactly like an unknown one, even when it has X posts", async () => {
  const foreignX = { id: id(2000), team_id: T.otherTeam, user_id: U.outsider, upload_id: UP.foreign, provider: "x", platform_account_id: id(2001), status: "posted", scheduled_for: iso(NOW - HOUR) };
  const foreignSame = { ...foreignX, id: id(2002), provider: "bluesky", platform_account_id: A.bsky };
  const db = makeDb({ scheduled_posts: [foreignX, foreignSame] });
  const run = async (uploadId) => plain(await posts(db).validatePost(testActor(), body({ upload_id: uploadId, targets: [{ account_id: A.x1 }, { account_id: A.bsky }] })));
  const foreign = await run(UP.foreign), unknown = await run(id(2999));
  assert.deepEqual(foreign.errors.map((e) => e.code), ["upload_not_found"]);
  assert.deepEqual(foreign.targets.map((t) => t.errors), [[], []]);
  assert.deepEqual(JSON.parse(JSON.stringify(foreign).replaceAll(UP.foreign, "ID")), JSON.parse(JSON.stringify(unknown).replaceAll(id(2999), "ID")));
  // The duplicate checks are team-scoped: another team's posts on an id never block this team.
  const scoped = makeDb({ scheduled_posts: [{ ...foreignX, upload_id: UP.ready }, { ...foreignSame, upload_id: UP.ready }] });
  await posts(scoped).createPost(testActor(), body({ targets: [{ account_id: A.x1 }, { account_id: A.bsky }] }));
  // …while this team's own duplicates are still caught.
  await rejects(posts(scoped).createPost(testActor(), body()), "duplicate_post");
  await rejects(posts(scoped).createPost(testActor(), body({ allow_duplicate: true, targets: [{ account_id: A.x2 }] })), "x_duplicate_across_accounts");
});

test("upload states: still rendering, failed render, expired or failed ticket", async () => {
  const up = (n, extra) => ({ id: id(n), team_id: T.team, user_id: U.me, file_path: "x.mp4", file_size: 5, storage_deleted: false, render_status: null, created_at: iso(NOW), ...extra });
  const ticket = (n, extra) => ({ id: id(n), team_id: T.team, user_id: U.me, status: "pending", filename: "c.mp4", content_type: "video/mp4", declared_size: 5, created_at: iso(NOW), ...extra });
  const s = posts(makeDb({
    uploads: [up(2100, { render_status: "rendering", render_started_at: iso(NOW - 60_000) }), up(2101, { render_status: "failed" })],
    upload_tickets: [ticket(2102, { status: "failed", failure_reason: "not a video" }), ticket(2103, { created_at: iso(NOW - 30 * HOUR) }), ticket(2104, { status: "expired" })],
  }));
  await assert.rejects(s.createPost(testActor(), body({ upload_id: id(2100) })), (e) => e.code === "upload_not_ready" && /still being processed\. Try again in a minute/.test(e.message) && !/complete/.test(e.message));
  await assert.rejects(s.createPost(testActor(), body({ upload_id: id(2101) })), (e) => e.code === "upload_deleted" && /retried in Clip Dash/.test(e.message) && /create a new upload/.test(e.message));
  for (const n of [2102, 2103, 2104]) {
    await assert.rejects(s.createPost(testActor(), body({ upload_id: id(n) })), (e) => e.code === "upload_deleted" && /no longer available/.test(e.message) && /Create a new upload/.test(e.message));
  }
});

test("validate with a read key says it cannot create, and reports the key's posts left today without using any", async () => {
  const db = makeDb();
  const fresh = plain(await posts(db).validatePost(testActor({ mode: "read" }), body()));
  assert.ok(fresh.targets[0].warnings.includes("This key can check posts but cannot create them."));
  assert.ok(!fresh.targets[0].warnings.some((w) => /mode is "read"/.test(w)));
  assert.equal(fresh.key_posts_remaining_today, 200);
  await posts(db).createPost(testActor(), body({ targets: [{ account_id: A.bsky }, { account_id: A.ig }] }));
  const after = plain(await posts(db).validatePost(testActor(), body({ allow_duplicate: true })));
  assert.equal(after.key_posts_remaining_today, 198);
  assert.equal(plain(await posts(db).validatePost(testActor(), body({ allow_duplicate: true }))).key_posts_remaining_today, 198);
  const full = makeDb();
  await full.client.rpc("api_rate_hit", { p_actor: `key:${KEY.mine}`, p_bucket: "posts", p_window_seconds: 86400, p_max: 200, p_cost: 200 });
  const v = plain(await posts(full).validatePost(testActor(), body()));
  assert.deepEqual([v.valid, v.key_posts_remaining_today, v.errors.map((e) => e.code)], [false, 0, ["rate_limited"]]);
});

test("caption_too_long names the unit: bytes, X's weighted count, characters", async () => {
  await assert.rejects(posts(makeDb()).createPost(testActor(), body({ caption: "😀".repeat(141), targets: [{ account_id: A.x1 }] })),
    (e) => e.code === "caption_too_long" && e.details.unit === "x_weighted" && /counts as 282 on X/.test(e.message) && /limit is 280/.test(e.message));
  await assert.rejects(posts(makeDb(), { env: PREVIEW }).createPost(testActor(), body({ title: "T", caption: "é".repeat(2501), targets: [{ account_id: A.yt }] })),
    (e) => e.code === "caption_too_long" && e.details.unit === "utf8_bytes" && /5,002 bytes/.test(e.message) && /limit is 5,000 bytes/.test(e.message));
  await assert.rejects(posts(makeDb()).createPost(testActor(), body({ caption: "a".repeat(2201), targets: [{ account_id: A.ig }] })),
    (e) => e.code === "caption_too_long" && /2,201 long \(emoji count as 2\)/.test(e.message));
});

test("YouTube refuses < and > in the title and the description", async () => {
  const s = posts(makeDb(), { env: PREVIEW });
  await assert.rejects(s.createPost(testActor(), body({ title: "a <b>", targets: [{ account_id: A.yt }] })),
    (e) => e.code === "validation_failed" && /targets\.0\.title/.test(e.message) && /YouTube/.test(e.message) && /</.test(e.message));
  await assert.rejects(s.createPost(testActor(), body({ title: "ok", targets: [{ account_id: A.bsky }, { account_id: A.yt, caption: "1 > 0" }] })),
    (e) => e.code === "validation_failed" && /targets\.1\.caption/.test(e.message));
  const v = plain(await s.validatePost(testActor(), body({ title: "<x>", caption: "<y>", targets: [{ account_id: A.yt }, { account_id: A.bsky }] })));
  assert.deepEqual(v.targets.map((t) => t.errors.map((e) => e.path)), [["targets.0.title", "targets.0.caption"], []]);
});

test("views: group status rules and post fields", async () => {
  const s = posts(makeDb());
  const gs = (list) => s.groupStatus(list);
  assert.equal(gs(["scheduled", "pending_approval"]), "pending_approval");
  assert.equal(gs(["draft", "draft"]), "draft");
  assert.equal(gs(["posted", "failed"]), "partially_failed");
  assert.equal(gs(["failed", "failed"]), "failed");
  assert.equal(gs(["posted", "posted"]), "posted");
  assert.equal(gs(["scheduled", "scheduled"]), "scheduled");
  assert.equal(gs(["posted", "posting"]), "in_progress");
  const v = plain(s.toPostView({ id: id(1), group_id: id(2), team_id: T.team, user_id: U.me, upload_id: UP.ready, provider: "instagram", platform_account_id: A.ig,
    status: "ig_processing", title: "", description: "Hi", privacy_status: "private", scheduled_for: "2026-12-09T12:00:00.123456+00:00", posted_at: null,
    last_error: "boom", platform_post_id: null, needs_choices: null, source: null, pending_since: null, created_at: "2026-12-09T11:00:00+00:00" }));
  assert.deepEqual([v.status, v.error, v.scheduled_for, v.created_at, v.source, v.needs_choices, v.approval_url, v.read_only, v.warnings],
    ["processing", null, "2026-12-09T12:00:00.123Z", "2026-12-09T11:00:00.000Z", "web", [], null, false, []]);
});

test("a video deleted between the checks and the insert leaves no post behind", async () => {
  const db = makeDb();
  const from = db.client.from;
  db.client.from = (table) => {
    const q = from(table);
    if (table !== "scheduled_posts") return q;
    return new Proxy(q, { get(target, prop) {
      if (prop === "insert") db.tables.uploads.find((u) => u.id === UP.ready).storage_deleted = true;
      return target[prop];
    } });
  };
  await assert.rejects(posts(db).createPost(testActor(), body({ targets: [{ account_id: A.ig }, { account_id: A.fb }] })), (e) => e.code === "upload_deleted");
  assert.equal(db.tables.scheduled_posts.length, 0);
});
