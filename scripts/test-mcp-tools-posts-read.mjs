// Run: node --test scripts/test-mcp-tools-posts-read.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { T, U, A, UP, NOW, HOUR, iso, id } from "./apiFixtures.mjs";
import { mcpDb, mcpActor, toolHarness, loadMcp } from "./mcpFixtures.mjs";

const G = id(3000);
const row = (n, over = {}) => ({ id: id(3000 + n), group_id: G, team_id: T.team, user_id: U.me, upload_id: UP.ready, provider: "instagram",
  platform_account_id: A.ig, status: "pending_approval", title: "", description: `caption ${n} ` + "x".repeat(200), privacy_status: "private",
  scheduled_for: iso(NOW + HOUR), posted_at: null, last_error: null, platform_post_id: null, needs_choices: [], source: "mcp",
  pending_since: iso(NOW), created_at: iso(NOW - n * 1000), ...over });
const tools = (db) => toolHarness(db, "src/lib/mcp/tools/postsRead.ts", "POST_READ_TOOLS");

test("list_posts: summaries with a 140-character caption preview, filters and paging", async () => {
  const db = mcpDb({ scheduled_posts: [row(1), row(2, { status: "failed", last_error: "Token has been revoked", group_id: id(3100) })] });
  const out = await tools(db)("list_posts", {});
  assert.deepEqual(out.structuredContent.posts.map((p) => p.id), [id(3001), id(3002)]);
  assert.equal(out.structuredContent.posts[0].caption_preview.length, 141);
  assert.equal("published_text" in out.structuredContent.posts[0], false);
  assert.deepEqual([out.structuredContent.posts[0].approval_required, out.structuredContent.posts[1].approval_required], [true, false]);
  assert.match(out.content[0].text, /waiting for approval · Instagram · id .* · approve at https:\/\/clipdash\.test\/approve\//);
  assert.deepEqual((await tools(db)("list_posts", { status: "failed" })).structuredContent.posts.map((p) => p.id), [id(3002)]);
  assert.equal((await tools(db)("list_posts", { limit: 26 })).structuredContent.error.code, "validation_failed");
});

test("get_post by post_id: full view and the approval sentence while pending", async () => {
  const out = await tools(mcpDb({ scheduled_posts: [row(1)] }))("get_post", { post_id: id(3001) });
  assert.equal(out.structuredContent.group, null);
  assert.deepEqual([out.structuredContent.post.approval_required, out.structuredContent.post.approval_url], [true, `https://clipdash.test/approve/${G}`]);
  assert.equal(out.structuredContent.text_shortened, false);
  assert.match(out.content[0].text, new RegExp(`Nothing is published until it is approved at https://clipdash\\.test/approve/${G}\\.$`));
});

test("get_post: the caller's text, what the platform receives, and why it would fail", async () => {
  const db = mcpDb({ scheduled_posts: [
    row(4, { provider: "linkedin", platform_account_id: A.li, title: "My LinkedIn text", description: "", group_id: id(3300) }),
    row(5, { provider: "youtube", platform_account_id: A.yt, title: "", description: "No title", group_id: id(3400) }),
  ] });
  const li = (await tools(db)("get_post", { post_id: id(3004) })).structuredContent.post;
  assert.deepEqual([li.title, li.caption, li.published_text.caption], [null, "My LinkedIn text", "My LinkedIn text"]);
  const yt = await tools(db)("get_post", { post_id: id(3005) });
  assert.match(yt.structuredContent.post.published_text.will_fail, /YouTube needs a title/);
  assert.match(yt.content[0].text, /It will fail as it stands: YouTube needs a title/);
});

test("get_post by group_id; exactly one id; other people's posts don't exist", async () => {
  const db = mcpDb({ scheduled_posts: [row(1), row(2, { provider: "x", platform_account_id: A.x1 }), row(3, { platform_account_id: A.mateBsky, provider: "bluesky", user_id: U.mate, group_id: id(3200) })] });
  const g = await tools(db)("get_post", { group_id: G });
  assert.deepEqual([g.structuredContent.group.status, g.structuredContent.group.posts.length], ["pending_approval", 2]);
  assert.equal((await tools(db)("get_post", {})).structuredContent.error.code, "validation_failed");
  assert.equal((await tools(db)("get_post", { post_id: id(3001), group_id: G })).structuredContent.error.code, "validation_failed");
  const hidden = await tools(db)("get_post", { post_id: id(3003) });
  assert.equal(hidden.structuredContent.error.code, "post_not_found");
});

test("a group of 20 long captions still fits the result budget, in UTF-8 bytes, with multi-byte text", async () => {
  for (const text of ["c".repeat(9_000), "漢".repeat(9_000), "😀".repeat(4_500)]) {
    const long = Array.from({ length: 20 }, (_, n) => row(10 + n, { description: text }));
    const out = await tools(mcpDb({ scheduled_posts: long }))("get_post", { group_id: G });
    assert.equal(out.isError, undefined, out.content[0].text);
    assert.equal(out.structuredContent.text_shortened, true);
    assert.equal(out.structuredContent.group.posts.length, 20);
    assert.ok(Buffer.byteLength(JSON.stringify(out.structuredContent), "utf8") <= 65_536);
  }
});

test("validate_post: read keys may check; nothing is written; problems are inside the result", async () => {
  const db = mcpDb();
  const out = await tools(db)("validate_post", { upload_id: UP.ready, caption: "Hello", schedule: { type: "now" },
    targets: [{ account_id: A.mateBsky }, { account_id: A.ig }] }, mcpActor({ mode: "read" }));
  assert.equal(out.isError, undefined);
  const v = out.structuredContent;
  assert.deepEqual(v.targets.map((t) => t.errors.map((e) => e.code)), [["account_not_allowed"], []]);
  assert.deepEqual([v.valid, v.approval_required, v.key_posts_remaining_today, v.targets[1].needs_choices, v.targets[1].posts_remaining], [false, true, 200, [], 50]);
  assert.ok(v.targets[1].warnings.includes("This key can check posts but cannot create them."));
  assert.equal(v.targets[1].published_text.will_fail, null);
  assert.match(out.content[0].text, /^Not valid yet\. The posts would wait for approval before publishing\. This key can create 200 more posts today \(UTC\)\./);
  assert.match(out.content[0].text, /This key can check posts but cannot create them\./);
  assert.equal(db.tables.scheduled_posts.length, 0);
  assert.equal(db.calls.some((c) => c.table === "rpc:api_rate_hit" && c.args[0][1].p_bucket === "posts"), false); // the allowance is read, not spent
});

test("the settings field doc follows Phase 1a's PLATFORM_SETTINGS, without the keys the API refuses", () => {
  const docs = loadMcp("src/lib/mcp/tools/postsRead.ts", mcpDb()).POST_FIELD_DOCS["targets.settings"];
  assert.match(docs, /tiktok: cover_timestamp_ms/);
  assert.match(docs, /facebook: none/);
  assert.doesNotMatch(docs, /localizations|default_language|privacy_level/);
});
