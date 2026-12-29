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
    row(5, { provider: "youtube", platform_account_id: A.yt, title: " ", description: "No title", group_id: id(3400) }),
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
  assert.match(out.content[0].text, /^Not valid yet\. The posts would wait for approval before publishing\. This connection can create 200 more posts today \(UTC\)\./);
  assert.match(out.content[0].text, /This key can check posts but cannot create them\./);
  assert.equal(db.tables.scheduled_posts.length, 0);
  assert.equal(db.calls.some((c) => c.table === "rpc:api_rate_hit" && c.args[0][1].p_bucket === "posts"), false); // the allowance is read, not spent
});

// ── Final fix wave (tasks 5-8 review) ──

const UUID_LINE = /id [0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}( |$)/;

test("list_posts text: whole lines only, within 2,000 characters, then how many more are in structuredContent", async () => {
  const many = Array.from({ length: 25 }, (_, n) => row(100 + n, { group_id: id(3600 + n) }));
  const out = await tools(mcpDb({ scheduled_posts: many }))("list_posts", { limit: 25 });
  const text = out.content[0].text;
  assert.equal(out.structuredContent.posts.length, 25);
  assert.ok(text.length <= 2_000, String(text.length));
  const lines = text.split("\n");
  const postLines = lines.filter((l) => l.startsWith("- "));
  assert.ok(postLines.length > 0 && postLines.length < 25);
  for (const l of postLines) assert.match(l, UUID_LINE);
  assert.equal(lines.at(-1), `… and ${25 - postLines.length} more in structuredContent.posts`);
  for (const l of postLines) assert.match(l, /approve at https:\/\/clipdash\.test\/approve\/[0-9a-f-]{36}$/, "no line was cut");
});

test("list_posts: paging with next_cursor, and the platform and since filters", async () => {
  const db = mcpDb({ scheduled_posts: [
    row(1, { created_at: iso(NOW - 3 * HOUR), group_id: id(3701) }),
    row(2, { provider: "x", platform_account_id: A.x1, created_at: iso(NOW - 2 * HOUR), group_id: id(3702) }),
    row(3, { created_at: iso(NOW - HOUR), group_id: id(3703) }),
  ] });
  const first = await tools(db)("list_posts", { limit: 2 });
  assert.deepEqual(first.structuredContent.posts.map((p) => p.id), [id(3003), id(3002)]);
  assert.ok(first.structuredContent.next_cursor);
  assert.match(first.content[0].text, /^2 posts; more with cursor:/);
  const second = await tools(db)("list_posts", { limit: 2, cursor: first.structuredContent.next_cursor });
  assert.deepEqual([second.structuredContent.posts.map((p) => p.id), second.structuredContent.next_cursor], [[id(3001)], null]);
  assert.deepEqual((await tools(db)("list_posts", { platform: "x" })).structuredContent.posts.map((p) => p.id), [id(3002)]);
  assert.deepEqual((await tools(db)("list_posts", { since: iso(NOW - 2 * HOUR - 1) })).structuredContent.posts.map((p) => p.id), [id(3003), id(3002)]);
  assert.equal((await tools(db)("list_posts", { since: iso(NOW + HOUR) })).content[0].text, "No posts found.");
});

test("get_post by group: the approval sentence comes right after the header", async () => {
  const db = mcpDb({ scheduled_posts: [row(1), row(2, { provider: "x", platform_account_id: A.x1 })] });
  const lines = (await tools(db)("get_post", { group_id: G })).content[0].text.split("\n");
  assert.match(lines[0], /^Post group .* is waiting for approval:$/);
  assert.equal(lines[1], `Nothing is published until it is approved at https://clipdash.test/approve/${G}.`);
  assert.match(lines[2], /^- waiting for approval · /);
});

test("validate_post: 'No approval would be needed.' for an auto key on Bluesky; whole-post problems are listed", async () => {
  const ok = await tools(mcpDb())("validate_post", { upload_id: UP.ready, caption: "Hi", schedule: { type: "now" }, targets: [{ account_id: A.bsky }] },
    mcpActor({ mode: "auto" }));
  assert.deepEqual([ok.structuredContent.valid, ok.structuredContent.approval_required], [true, false]);
  assert.match(ok.content[0].text, /^Valid\. No approval would be needed\./);
  const bad = await tools(mcpDb())("validate_post", { upload_id: UP.deleted, caption: "Hi", schedule: { type: "now" }, targets: [{ account_id: A.ig }] });
  assert.equal(bad.structuredContent.valid, false);
  assert.ok(bad.structuredContent.errors.length > 0);
  const e = bad.structuredContent.errors[0];
  assert.ok(bad.content[0].text.includes(`Problems with the whole post: ${e.path}: ${e.message}`));
});

test("caption_preview never splits a surrogate pair; a summary has exactly PostSummarySchema's fields", () => {
  const views = loadMcp("src/lib/mcp/views.ts", mcpDb());
  const full = { id: id(1), group_id: G, platform: "instagram", account_id: A.ig, status: "pending_approval", scheduled_for: null, posted_at: null,
    error: null, post_url: null, approval_required: true, approval_url: null, needs_choices: [], source: "mcp", read_only: false, created_at: iso(NOW),
    caption: "a".repeat(139) + "😀".repeat(10), title: null, published_text: { title: null, caption: "", truncated: false, will_fail: null }, warnings: [] };
  const s = views.toPostSummary(full);
  assert.equal(s.caption_preview, "a".repeat(139) + "…");
  assert.doesNotMatch(s.caption_preview, /[\uD800-\uDBFF](?![\uDC00-\uDFFF])/);
  assert.deepEqual(Object.keys(s).sort(), Object.keys(views.PostSummarySchema.shape).sort());
  assert.equal(views.toPostSummary({ ...full, caption: "short" }).caption_preview, "short");
});

test("no 'approved at null': the approval sentence and a post line without an approval_url", () => {
  const { approvalSentence } = loadMcp("src/lib/mcp/tools/postsRead.ts", mcpDb());
  const { postLine } = loadMcp("src/lib/mcp/views.ts", mcpDb());
  assert.equal(approvalSentence(null), "Nothing is published until it is approved.");
  assert.equal(approvalSentence("https://clipdash.test/approve/g"), "Nothing is published until it is approved at https://clipdash.test/approve/g.");
  const line = postLine({ id: id(1), platform: "x", status: "pending_approval", scheduled_for: null, post_url: null, approval_required: true,
    approval_url: null, needs_choices: [], error: null });
  assert.doesNotMatch(line, /null/);
  assert.match(line, /^- waiting for approval · X · id /);
});

test("the settings field doc follows Phase 1a's PLATFORM_SETTINGS, without the keys the API refuses", () => {
  const docs = loadMcp("src/lib/mcp/tools/postsRead.ts", mcpDb()).POST_FIELD_DOCS["targets.settings"];
  assert.match(docs, /tiktok: cover_timestamp_ms/);
  assert.match(docs, /facebook: none/);
  assert.doesNotMatch(docs, /localizations|default_language|privacy_level/);
});
