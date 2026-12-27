// Run: node --test scripts/test-api-v1-posts-read.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { makeDb, loadService, testActor, plain, T, U, A, UP, NOW, HOUR, iso, id } from "./apiFixtures.mjs";

const G = id(1500);
const row = (n, over = {}) => ({ id: id(1500 + n), group_id: G, team_id: T.team, user_id: U.me, upload_id: UP.ready, provider: "bluesky",
  platform_account_id: A.bsky, status: "scheduled", title: "", description: `post ${n}`, privacy_status: "private", scheduled_for: iso(NOW + HOUR),
  posted_at: null, last_error: null, platform_post_id: null, needs_choices: [], source: "api", created_at: iso(NOW - n * 1000), ...over });
const seed = () => makeDb({ scheduled_posts: [
  row(1), row(2, { status: "ig_processing", provider: "instagram", platform_account_id: A.ig }),
  row(3, { status: "failed", last_error: "Token has been revoked", group_id: id(1600) }),
  row(4, { status: "draft", source: "web", group_id: id(1601) }),
  row(5, { provider: "youtube", platform_account_id: A.yt, status: "posted", platform_post_id: "abc", youtube_settings: { is_short: true }, group_id: id(1602) }),
  row(6, { platform_account_id: A.mateBsky, user_id: U.mate, group_id: id(1603) }),
  row(7, { team_id: T.otherTeam, platform_account_id: A.foreignBsky, group_id: id(1604) }),
] });
const s = (db) => loadService("src/lib/services/posts.ts", db);

test("list: the actor's accounts only (website rows too), newest first, status names for agents", async () => {
  const out = plain(await s(seed()).listPosts(testActor(), { limit: 25 }));
  // 1505 is on YouTube, which is "off" for this team: still readable, just not creatable.
  assert.deepEqual(out.posts.map((p) => p.id), [id(1501), id(1502), id(1503), id(1504), id(1505)]);
  assert.deepEqual(out.posts.map((p) => p.status), ["scheduled", "processing", "failed", "draft", "posted"]);
  assert.deepEqual([out.posts[3].read_only, out.posts[3].source], [true, "web"]);
  assert.equal(out.posts[2].error, "Bluesky disconnected — reconnect in Settings");
});

test("list filters and pages", async () => {
  const db = seed();
  assert.deepEqual(plain(await s(db).listPosts(testActor(), { limit: 25, status: "failed" })).posts.map((p) => p.id), [id(1503)]);
  assert.deepEqual(plain(await s(db).listPosts(testActor(), { limit: 25, status: "processing" })).posts.map((p) => p.id), [id(1502)]);
  assert.deepEqual(plain(await s(db).listPosts(testActor(), { limit: 25, platform: "instagram" })).posts.map((p) => p.id), [id(1502)]);
  assert.deepEqual(plain(await s(db).listPosts(testActor(), { limit: 25, since: iso(NOW - 2500) })).posts.map((p) => p.id), [id(1501), id(1502)]);
  // An offset other than Z means the same instant.
  assert.deepEqual(plain(await s(db).listPosts(testActor(), { limit: 25, since: "2026-12-09T06:59:57.500-05:00" })).posts.map((p) => p.id), [id(1501), id(1502)]);
  const p1 = plain(await s(db).listPosts(testActor(), { limit: 2 }));
  const p2 = plain(await s(db).listPosts(testActor(), { limit: 2, cursor: p1.next_cursor }));
  assert.deepEqual(p2.posts.map((p) => p.id), [id(1503), id(1504)]);
  // The key's allow-list narrows what it sees.
  assert.deepEqual(plain(await s(db).listPosts(testActor({ allowedAccountIds: [A.ig] }), { limit: 25 })).posts.map((p) => p.id), [id(1502)]);
  assert.deepEqual(plain(await s(db).listPosts(testActor({ allowedAccountIds: [] }), { limit: 25 })), { posts: [], next_cursor: null });
});

test("paging is stable when posts share created_at", async () => {
  const at = iso(NOW - 5000);
  const db = makeDb({ scheduled_posts: [1, 2, 3, 4, 5].map((n) => row(n, { created_at: at })) });
  const seen = [];
  let cursor;
  do {
    const page = plain(await s(db).listPosts(testActor(), { limit: 2, cursor }));
    seen.push(...page.posts.map((p) => p.id));
    cursor = page.next_cursor;
  } while (cursor);
  assert.deepEqual(seen, [id(1505), id(1504), id(1503), id(1502), id(1501)]);
});

test("get: published text, approval link only while pending; others' rows don't exist", async () => {
  assert.equal(plain(await s(seed()).getPost(testActor(), id(1501))).approval_url, null);
  const pending = makeDb({ scheduled_posts: [row(1, { status: "pending_approval" })] });
  const pv = plain(await s(pending).getPost(testActor(), id(1501)));
  assert.equal(pv.approval_url, `https://clipdash.test/approve/${G}`);
  assert.deepEqual(pv.published_text, { title: null, caption: "post 1", truncated: false, will_fail: null });
  for (const hidden of [id(1506), id(1507), id(1599), "not-a-uuid"]) await assert.rejects(s(seed()).getPost(testActor(), hidden), (e) => e.code === "post_not_found");
  // Outside the key's allow-list is the same as not existing.
  await assert.rejects(s(seed()).getPost(testActor({ allowedAccountIds: [A.ig] }), id(1501)), (e) => e.code === "post_not_found");
});

test("LinkedIn: a caption stored in the title column reads back as the caption", async () => {
  const db = makeDb({ scheduled_posts: [
    row(1, { provider: "linkedin", platform_account_id: A.li, title: "Hello", description: "" }),
    row(2, { provider: "linkedin", platform_account_id: A.li, title: "Big news", description: "Hello", group_id: id(1610) }),
  ] });
  const solo = plain(await s(db).getPost(testActor(), id(1501)));
  assert.deepEqual([solo.title, solo.caption, solo.published_text], [null, "Hello", { title: "Hello", caption: "Hello", truncated: false, will_fail: null }]);
  const both = plain(await s(db).getPost(testActor(), id(1502)));
  assert.deepEqual([both.title, both.caption, both.published_text], ["Big news", "Hello", { title: "Big news", caption: "Big news\n\nHello", truncated: false, will_fail: null }]);
});

test("YouTube Shorts link to /shorts/", async () => {
  const db = makeDb({ scheduled_posts: [row(5, { provider: "youtube", platform_account_id: A.yt, status: "posted", platform_post_id: "abc", youtube_settings: { is_short: true } })] });
  assert.equal(plain(await s(db).getPost(testActor(), id(1505))).post_url, "https://www.youtube.com/shorts/abc");
});

test("group view and group status", async () => {
  const g = plain(await s(seed()).getPostGroup(testActor(), G));
  assert.deepEqual([g.status, g.posts.length], ["in_progress", 2]);
  // Only the actor's own rows of a group are shown.
  assert.deepEqual(g.posts.map((p) => p.id), [id(1502), id(1501)]);
  for (const hidden of [id(1603), id(1604), "nope"]) await assert.rejects(s(seed()).getPostGroup(testActor(), hidden), (e) => e.code === "group_not_found");
  const gs = (list) => s(makeDb()).groupStatus(list);
  assert.equal(gs(["scheduled", "pending_approval"]), "pending_approval");
  assert.equal(gs(["posted", "failed"]), "partially_failed");
  assert.equal(gs(["posted", "posted"]), "posted");
  assert.equal(gs(["scheduled", "scheduled"]), "scheduled");
  assert.equal(gs(["posted", "posting"]), "in_progress");
});
