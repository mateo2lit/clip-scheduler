// Run: node --test scripts/test-approval-edit.mjs
// The person's own changes on the approval page: the text and the AI label of one pending post, and
// approving or removing only some posts of a group. None of it can be reached with an API key.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { callRoute, root, teamAuthAs } from "./harness.mjs";
import { makeDb, loadService, testActor, webActor, plain, T, U, A, UP, KEY, NOW, HOUR, iso, id, ENV } from "./apiFixtures.mjs";

const PREVIEW = { ...ENV, API_PREVIEW_TEAM_IDS: T.team };
const G = id(2000);
const r = (n, account, provider, over = {}) => ({ id: id(2000 + n), group_id: G, team_id: T.team, user_id: U.me, upload_id: UP.ready, provider,
  platform_account_id: account, status: "pending_approval", title: "", description: "Hello", privacy_status: "private", scheduled_for: iso(NOW + HOUR),
  needs_choices: [], source: "api", created_by_key_id: KEY.mine, pending_since: iso(NOW - HOUR), created_at: iso(NOW - HOUR + n), ...over });
const db0 = (posts) => makeDb({ scheduled_posts: posts });
const BOARDS = { "@/lib/pinterestBoardLookup": { findPinterestBoard: async (_s, boardId) => ({ ok: true, board: { id: boardId, name: "Ideas" } }) } };
// Loading the service compiles everything it imports, so each database keeps the one it got.
const loaded = new Map();
const svc = (db, env = PREVIEW) => {
  const known = loaded.get(db);
  if (known?.env === env) return known.service;
  const service = loadService("src/lib/services/approvals.ts", db, { env, mocks: BOARDS });
  loaded.set(db, { env, service });
  return service;
};
const view = async (db) => plain(await svc(db).getApprovalView(webActor(), G));
const row = (db, n) => db.tables.scheduled_posts.find((x) => x.id === id(2000 + n));
const code = (c) => (e) => e.code === c;
/** Edits post n with the version the page has now. */
const edit = async (db, n, change, web = webActor()) => plain(await svc(db).editPendingPost(web, G, id(2000 + n), { content_version: (await view(db)).content_version, ...change }));

test("the person's text is what will be published, on every platform", async () => {
  const cases = [
    [A.yt, "youtube", { title: "Old", description: "d" }, { title: "New title", caption: "New text" }, { title: "New title", caption: "New text" }],
    [A.fb, "facebook", { title: "Old" }, { title: "", caption: "New text" }, { title: "", caption: "New text" }],
    [A.pin, "pinterest", { title: "Old" }, { title: "New title", caption: "New text" }, { title: "New title", caption: "New text" }],
    [A.li, "linkedin", { title: "Hello", description: "" }, { title: "Head", caption: "New text" }, { title: "Head", caption: "Head\n\nNew text" }],
    // One text: a title the API sent was already in front of the caption, and the edit replaces both.
    [A.x1, "x", { title: "Old" }, { caption: "New text" }, { title: null, caption: "New text" }],
    [A.tt, "tiktok", { title: "Old" }, { caption: "New #tag" }, { title: null, caption: "New #tag" }],
    [A.ig, "instagram", { title: "Old" }, { caption: "New text" }, { title: null, caption: "New text" }],
    [A.bsky, "bluesky", {}, { caption: "New text" }, { title: null, caption: "New text" }],
  ];
  for (const [account, provider, over, change, published] of cases) {
    const db = db0([r(1, account, provider, over)]);
    const out = await edit(db, 1, change);
    assert.deepEqual([out.published_text.title, out.published_text.caption], [published.title, published.caption], provider);
    const after = await view(db);
    assert.deepEqual(after.rows[0].published_text, out.published_text, provider);
    assert.equal(after.content_version, out.content_version, `${provider}: the version returned is the one the page can approve`);
    assert.equal(row(db, 1).status, "pending_approval");
  }
});

test("the editor starts from the text as it is published; a title becomes part of the caption where there is no title", async () => {
  const start = async (...a) => (await view(db0([r(1, ...a)]))).rows[0].edit_text;
  assert.deepEqual(await start(A.x1, "x", { title: "Head" }), { title: null, caption: "Head\n\nHello" });
  assert.deepEqual(await start(A.li, "linkedin", { title: "Only a caption", description: "" }), { title: "", caption: "Only a caption" });
  assert.deepEqual(await start(A.li, "linkedin", { title: "Head" }), { title: "Head", caption: "Hello" });
  assert.deepEqual(await start(A.yt, "youtube", { title: "T" }), { title: "T", caption: "Hello" });
  assert.equal(await start(A.ig, "instagram", { instagram_settings: { ig_type: "story" } }), null, "a Story shows no text");
  // Text set for this platform on the website is what the person sees and changes; the change replaces it.
  const web = db0([r(1, A.fb, "facebook", { source: "web", title: "T", facebook_settings: { title_override: "FB title", description_override: "FB text", x: 1 } })]);
  assert.deepEqual((await view(web)).rows[0].edit_text, { title: "FB title", caption: "FB text" });
  const out = await edit(web, 1, { title: "FB title", caption: "Mine" });
  assert.deepEqual([out.published_text.title, out.published_text.caption, row(web, 1).facebook_settings], ["FB title", "Mine", { x: 1 }]);
});

test("the API's own text rules apply, and a refused change writes nothing", async () => {
  const cases = [
    [A.x1, "x", {}, { caption: "a".repeat(281) }, "caption_too_long"],
    [A.tt, "tiktok", {}, { caption: "a".repeat(2201) }, "caption_too_long"],
    [A.yt, "youtube", { title: "T" }, { title: "a".repeat(101) }, "caption_too_long"],
    [A.yt, "youtube", { title: "T" }, { title: " " }, "validation_failed"],
    [A.yt, "youtube", { title: "T" }, { caption: "a <b> c" }, "validation_failed"],
    [A.li, "linkedin", {}, { title: "", caption: " " }, "validation_failed"],
    [A.x1, "x", {}, { title: "A title", caption: "x" }, "validation_failed"],
    [A.bsky, "bluesky", {}, { ai_generated: true }, "validation_failed"],
    [A.ig, "instagram", { instagram_settings: { ig_type: "story" } }, { caption: "x" }, "validation_failed"],
  ];
  for (const [account, provider, over, change, expected] of cases) {
    const db = db0([r(1, account, provider, over)]);
    const before = plain(row(db, 1));
    await assert.rejects(edit(db, 1, change), code(expected), `${provider} ${JSON.stringify(change).slice(0, 60)}`);
    assert.deepEqual(plain(row(db, 1)), before);
  }
});

test("an approval prepared before the person's edit can never go through", async () => {
  const db = db0([r(1, A.bsky, "bluesky"), r(5, A.ig, "instagram")]);
  const before = await view(db);
  const out = await edit(db, 1, { caption: "Changed" });
  assert.notEqual(row(db, 1).pending_since, iso(NOW - HOUR));
  await assert.rejects(svc(db).approveGroup(webActor(), G, { content_version: before.content_version, choices: {} }), code("content_changed"));
  // The page goes on with the returned version.
  assert.equal((await svc(db).approveGroup(webActor(), G, { content_version: out.content_version, choices: {} })).approved.length, 2);
  assert.equal(row(db, 1).description, "Changed");
});

test("the returned version covers only the person's own change: another change in between still stops the approval", async () => {
  const db = db0([r(1, A.bsky, "bluesky"), r(5, A.ig, "instagram")]);
  const version = (await view(db)).content_version;
  const realFrom = db.client.from;
  let reads = 0;
  db.client.from = (table) => {
    // While the edit is being written, the app changes the other post.
    if (table === "scheduled_posts" && ++reads === 2) row(db, 5).description = "Changed by the app";
    return realFrom(table);
  };
  const out = plain(await svc(db).editPendingPost(webActor(), G, id(2001), { content_version: version, caption: "Mine" }));
  db.client.from = realFrom;
  await assert.rejects(svc(db).approveGroup(webActor(), G, { content_version: out.content_version, choices: {} }), code("content_changed"));
});

test("an edit of a post that changed or was approved meanwhile is refused", async () => {
  const db = db0([r(1, A.bsky, "bluesky")]);
  const version = (await view(db)).content_version;
  row(db, 1).description = "Changed by the app";
  await assert.rejects(svc(db).editPendingPost(webActor(), G, id(2001), { content_version: version, caption: "Mine" }), code("content_changed"));
  const db2 = db0([r(1, A.bsky, "bluesky")]);
  const v2 = (await view(db2)).content_version;
  const realFrom = db2.client.from;
  let reads = 0;
  db2.client.from = (table) => {
    if (table === "scheduled_posts" && ++reads === 2) row(db2, 1).status = "scheduled";
    return realFrom(table);
  };
  await assert.rejects(svc(db2).editPendingPost(webActor(), G, id(2001), { content_version: v2, caption: "Mine" }), code("content_changed"));
  assert.equal(row(db2, 1).description, "Hello");
});

test("only the person who connected the account can edit, and only a pending post of the group", async () => {
  const db = db0([r(1, A.bsky, "bluesky"), r(5, A.ig, "instagram", { status: "scheduled" }), r(6, A.mateBsky, "bluesky", { user_id: U.mate })]);
  const { content_version } = await view(db);
  const change = { content_version, caption: "x" };
  await assert.rejects(svc(db).editPendingPost(webActor({ userId: U.mate, role: "admin" }), G, id(2001), change), code("group_not_found"));
  await assert.rejects(svc(db).editPendingPost(webActor({ teamId: T.otherTeam, userId: U.outsider }), G, id(2001), change), code("group_not_found"));
  for (const n of [5, 6, 99]) await assert.rejects(svc(db).editPendingPost(webActor(), G, id(2000 + n), change), code("group_not_found"), String(n));
  assert.ok(db.tables.scheduled_posts.every((x) => x.description === "Hello"));
});

test("saving the same text again changes nothing, and is not logged; a change is logged without the text", async () => {
  const db = db0([r(1, A.bsky, "bluesky")]);
  const version = (await view(db)).content_version;
  assert.equal((await edit(db, 1, { caption: "Hello" })).content_version, version);
  assert.ok(!db.tables.api_audit_log.some((x) => x.action === "post_updated"));
  await edit(db, 1, { caption: "Private words" });
  const entry = db.tables.api_audit_log.at(-1);
  assert.deepEqual([entry.action, entry.actor_kind, entry.user_id, entry.target_id, entry.detail], ["post_updated", "web", U.me, id(2001), "text; on the approval page"]);
});

test("the AI label: the app's value is where the switch starts, and the person can turn it on or off", async () => {
  for (const [account, provider, column, key] of [[A.tt, "tiktok", "tiktok_settings", "aigc_disclosure"], [A.yt, "youtube", "youtube_settings", "contains_synthetic_media"],
    [A.ig, "instagram", "instagram_settings", "ai_generated"], [A.x1, "x", "x_settings", "made_with_ai"], [A.pin, "pinterest", "pinterest_settings", "ai_generated"]]) {
    const db = db0([r(1, account, provider, { title: "T", [column]: { [key]: true, link: "keep" } })]);
    assert.equal((await view(db)).rows[0].ai_generated, true, provider);
    const off = await edit(db, 1, { ai_generated: false });
    assert.deepEqual([off.ai_generated, row(db, 1)[column]], [false, { link: "keep" }], provider);
    assert.equal((await view(db)).content_version, off.content_version, provider);
    await edit(db, 1, { ai_generated: true });
    assert.deepEqual(row(db, 1)[column], { link: "keep", [key]: true }, provider);
  }
  // From nothing at all, and no such label on Bluesky, Facebook and LinkedIn.
  const db = db0([r(1, A.yt, "youtube", { title: "T" }), r(2, A.bsky, "bluesky"), r(3, A.fb, "facebook"), r(4, A.li, "linkedin")]);
  assert.deepEqual((await view(db)).rows.map((x) => x.ai_generated), [false, null, null, null]);
  await edit(db, 1, { ai_generated: true });
  assert.deepEqual(row(db, 1).youtube_settings, { contains_synthetic_media: true });
});

test("the AI label the person set is what gets approved and published", async () => {
  const { youtubeExtras } = await import("../src/lib/postOptions.ts");
  const db = db0([r(1, A.yt, "youtube", { title: "T" })]);
  const { content_version } = await edit(db, 1, { ai_generated: true });
  await svc(db).approveGroup(webActor(), G, { content_version, choices: { [id(2001)]: { youtube: { privacy_status: "public", made_for_kids: false } } } });
  assert.deepEqual(row(db, 1).youtube_settings, { contains_synthetic_media: true, made_for_kids: false });
  assert.equal(youtubeExtras(row(db, 1).youtube_settings).status.containsSyntheticMedia, true);
});

// ---- Some posts of a group ----

test("approving some posts leaves the others pending, and the page can go on with the version it gets", async () => {
  const db = db0([r(1, A.bsky, "bluesky"), r(2, A.tt, "tiktok"), r(5, A.ig, "instagram")]);
  const s = svc(db);
  const { content_version } = await view(db);
  // TikTok's choices are not made, and not needed for the others.
  const out = plain(await s.approveGroup(webActor(), G, { content_version, choices: {}, post_ids: [id(2001), id(2005)] }));
  assert.deepEqual([out.approved, Object.keys(out.scheduled_for)], [[id(2001), id(2005)], [id(2001), id(2005)]]);
  assert.deepEqual([1, 2, 5].map((n) => row(db, n).status), ["scheduled", "pending_approval", "scheduled"]);
  const after = await view(db);
  assert.deepEqual([after.rows.map((x) => x.post_id), after.content_version], [[id(2002)], out.remaining_content_version]);
  // Approving everything says nothing is left.
  const all = db0([r(1, A.bsky, "bluesky")]);
  assert.equal((await svc(all).approveGroup(webActor(), G, { content_version: (await view(all)).content_version, choices: {} })).remaining_content_version, null);
});

test("the chosen posts are still all or nothing, and any change to the group stops them", async () => {
  const rows = () => [r(1, A.bsky, "bluesky"), r(2, A.tt, "tiktok"), r(3, A.yt, "youtube", { title: "T" })];
  const db = db0(rows());
  const { content_version } = await view(db);
  await assert.rejects(svc(db).approveGroup(webActor(), G, { content_version, choices: {}, post_ids: [id(2001), id(2003)] }), code("choices_missing"));
  assert.ok(db.tables.scheduled_posts.every((x) => x.status === "pending_approval"));
  // A post that was left out changed: the page is out of date all the same.
  row(db, 2).description = "changed";
  await assert.rejects(svc(db).approveGroup(webActor(), G, { content_version, choices: {}, post_ids: [id(2001)] }), code("content_changed"));
  for (const [post_ids, choices] of [[[], {}], [[id(2999)], {}], [["nope"], {}], [[id(2001)], { [id(2003)]: { youtube: { privacy_status: "public", made_for_kids: false } } }]]) {
    const fresh = db0(rows());
    await assert.rejects(svc(fresh).approveGroup(webActor(), G, { content_version: (await view(fresh)).content_version, choices, post_ids }), code("validation_failed"), JSON.stringify(post_ids));
    assert.ok(fresh.tables.scheduled_posts.every((x) => x.status === "pending_approval"));
  }
});

test("a teammate's post can't be picked by its id, nor removed", async () => {
  const db = db0([r(1, A.bsky, "bluesky"), r(6, A.mateBsky, "bluesky", { user_id: U.mate })]);
  const { content_version } = await view(db);
  await assert.rejects(svc(db).approveGroup(webActor(), G, { content_version, choices: {}, post_ids: [id(2006)] }), code("validation_failed"));
  await assert.rejects(svc(db).rejectGroup(webActor(), G, { post_ids: [id(2006)] }), code("validation_failed"));
  assert.equal(db.tables.scheduled_posts.length, 2);
});

test("removing one post keeps the others; no list removes them all, as before", async () => {
  const db = db0([r(1, A.bsky, "bluesky"), r(2, A.tt, "tiktok")]);
  const out = plain(await svc(db).rejectGroup(webActor(), G, { post_ids: [id(2002)] }));
  const after = await view(db);
  assert.deepEqual([out.deleted, after.rows.map((x) => x.post_id), out.remaining_content_version], [[id(2002)], [id(2001)], after.content_version]);
  assert.deepEqual(plain(await svc(db).rejectGroup(webActor(), G)), { group_id: G, deleted: [id(2001)], remaining_content_version: null });
});

test("a platform switched off after the post was made is named in the view, with the reason", async () => {
  const rows = plain(await svc(db0([r(1, A.bsky, "bluesky"), r(3, A.yt, "youtube", { title: "T" })]), ENV).getApprovalView(webActor(), G)).rows;
  assert.equal(rows[0].unavailable_reason, null);
  assert.match(rows[1].unavailable_reason, /^YouTube posting through AI apps and the API is not open yet/);
});

// ---- Never with an API key ----

const EDIT_ROUTE = "src/app/api/approvals/[groupId]/posts/[postId]/route.ts";
const ROUTES = [
  [EDIT_ROUTE, "PATCH", (v) => ({ content_version: v, caption: "From a key" })],
  ["src/app/api/approvals/[groupId]/approve/route.ts", "POST", (v) => ({ content_version: v, post_ids: [id(2001)] })],
  ["src/app/api/approvals/[groupId]/reject/route.ts", "POST", () => ({ post_ids: [id(2001)] })],
];

test("an API key is refused on every approval route, by the real sign-in check, before anything is read", async () => {
  const apiKey = `cd_live_${"a".repeat(43)}`;
  const db = db0([r(1, A.bsky, "bluesky")]);
  const { content_version } = await view(db);
  db.client.auth.getUser ??= async () => ({ data: { user: null }, error: { message: "invalid JWT" } });
  for (const [rel, method, body] of ROUTES) {
    // Not even with a key of the approver's own: teamAuth is the real module here.
    const route = loadService(rel, db, { env: PREVIEW, mocks: BOARDS });
    const before = db.calls.filter((c) => c.table === "scheduled_posts").length;
    const res = await callRoute(route[method], { method, params: { groupId: G, postId: id(2001) }, headers: { authorization: `Bearer ${apiKey}` }, body: body(content_version) });
    assert.equal(res.status, 401, rel);
    assert.equal(db.calls.filter((c) => c.table === "scheduled_posts").length, before, rel);
    assert.equal(typeof (await callRoute(route[method], { method, params: { groupId: G, postId: id(2001) }, body: body(content_version) })).body.error, "string", "no token: the website's own refusal");
  }
  assert.deepEqual([row(db, 1).description, row(db, 1).status], ["Hello", "pending_approval"]);
});

test("nothing for API keys leads to the approval service, and MCP only through the one door for a person's own press in the chat", () => {
  const seen = new Set();
  const walk = (dir) => fs.readdirSync(path.join(root, dir), { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(`${dir}/${e.name}`) : [`${dir}/${e.name}`]));
  const DOOR = "src/lib/services/chatApprovals.ts";
  const doors = new Set();
  const follow = (file, from) => {
    if (file === DOOR) return void doors.add(from);
    if (seen.has(file)) return;
    seen.add(file);
    for (const [, spec] of fs.readFileSync(path.join(root, file), "utf8").matchAll(/from "(@\/[^"]+|\.\.?\/[^"]+)"/g)) {
      const base = spec.startsWith("@/") ? `src/${spec.slice(2)}` : path.posix.join(path.posix.dirname(file), spec);
      const found = [`${base}.ts`, `${base}.tsx`, base, `${base}/index.ts`].find((f) => fs.existsSync(path.join(root, f)) && fs.statSync(path.join(root, f)).isFile());
      if (found) follow(found, file);
    }
  };
  for (const file of walk("src/app/api/v1")) follow(file);
  assert.deepEqual([...doors], []);
  for (const file of [...walk("src/app/api/mcp"), ...walk("src/lib/mcp")]) follow(file);
  assert.deepEqual([...doors].sort(), ["src/lib/mcp/tools/postBox.ts", "src/lib/mcp/tools/postBoxApprove.ts"]);
  assert.ok(seen.has("src/lib/services/posts.ts"), "the walk works");
  assert.ok(!seen.has("src/lib/services/approvals.ts"));
});

test("the edit route: the person's session, the envelope, never cached; an unknown field is refused", async () => {
  const db = db0([r(1, A.bsky, "bluesky")]);
  const route = loadService(EDIT_ROUTE, db, { env: PREVIEW, mocks: { ...BOARDS, "@/lib/teamAuth": teamAuthAs({ userId: U.me, teamId: T.team, role: "owner" }) } });
  const { content_version } = await view(db);
  const send = (body) => callRoute(route.PATCH, { method: "PATCH", params: { groupId: G, postId: id(2001) }, body });
  for (const bad of [{ content_version }, { caption: "x" }, { content_version, caption: "x", status: "scheduled" }, { content_version, caption: "x", scheduled_for: iso(NOW) }]) {
    assert.deepEqual([(await send(bad)).status, row(db, 1).description], [400, "Hello"], JSON.stringify(bad));
  }
  const ok = await send({ content_version, caption: "Mine" });
  assert.deepEqual([ok.status, ok.body.data.published_text.caption, ok.headers.get("cache-control")], [200, "Mine", "no-store"]);
});

test("Pinterest boards, creator info and real Pinterest or LinkedIn names never reach an API answer", async () => {
  const db = db0([r(4, A.pin, "pinterest", { pinterest_settings: { board_id: "555", board_section_id: "77" } }), r(7, A.li, "linkedin", { title: "T" })]);
  for (const a of db.tables.platform_accounts) if (["pinterest", "linkedin"].includes(a.provider)) a.label = a.profile_name = "Jane Realname";
  const posts = loadService("src/lib/services/posts.ts", db, { env: PREVIEW });
  const accounts = loadService("src/lib/services/accounts.ts", db, { env: PREVIEW });
  const actor = testActor();
  const answers = [await posts.listPosts(actor, { limit: 25 }), await posts.getPostGroup(actor, G), await accounts.accountList(actor)];
  answers.push(await posts.validatePost(actor, { upload_id: UP.ready, caption: "c", targets: [{ account_id: A.pin, settings: { board_id: "555" } }], schedule: { type: "now" } }));
  assert.doesNotMatch(JSON.stringify(answers), /Realname|"555"|"77"|board_section|nickname/);
  // The person sees the real one.
  assert.equal((await view(db)).rows[0].account.profile_name, "Jane Realname");
});
