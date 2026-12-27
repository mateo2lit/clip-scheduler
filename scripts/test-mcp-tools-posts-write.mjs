// Run: node --test scripts/test-mcp-tools-posts-write.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { emailMock, ENV, T, U, A, UP, KEY, NOW, HOUR, iso, id } from "./apiFixtures.mjs";
import { mcpDb, mcpActor, toolHarness, loadMcp } from "./mcpFixtures.mjs";

const tools = (db, emails = emailMock()) => toolHarness(db, "src/lib/mcp/tools/postsWrite.ts", "POST_WRITE_TOOLS", { emails });
const args = (over = {}) => ({ upload_id: UP.ready, caption: "Hello", targets: [{ account_id: A.ig }], schedule: { type: "now" },
  idempotency_key: "key-0001-abcdef", ...over });

test("waiting for approval: says so plainly, gives approval_url, rows are source mcp, one email", async () => {
  const db = mcpDb(); const emails = emailMock();
  const out = await tools(db, emails)("create_post", args({ targets: [{ account_id: A.ig }, { account_id: A.x1 }] }));
  const g = out.structuredContent.group;
  assert.deepEqual([g.status, g.approval_required, out.structuredContent.waiting_for_approval, out.structuredContent.replayed], ["pending_approval", true, true, false]);
  assert.ok(out.content[0].text.includes(`Waiting for approval: nothing is published until the person who connected these accounts approves it at ${g.approval_url}.`));
  // each post's warnings (filled in at creation) are shown, one line per post
  assert.ok(g.posts[0].warnings.length > 0);
  assert.ok(out.content[0].text.includes(`- Instagram · id ${g.posts[0].id}: ${g.posts[0].warnings.join(" ")}`));
  assert.deepEqual(db.tables.scheduled_posts.map((r) => [r.source, r.created_by_key_id]), [["mcp", KEY.mine], ["mcp", KEY.mine]]);
  assert.deepEqual(emails.sent.map((m) => m.name), ["sendApprovalNeededEmail"]);
});

test("auto: Bluesky with an auto key is scheduled and says no approval is needed", async () => {
  const out = await tools(mcpDb())("create_post", args({ targets: [{ account_id: A.bsky }] }), mcpActor({ mode: "auto" }));
  assert.deepEqual([out.structuredContent.group.status, out.structuredContent.waiting_for_approval], ["scheduled", false]);
  assert.match(out.content[0].text, /publishing within a few minutes\. No approval is needed for these accounts\.$/);
});

test("retry with the same key after a timeout: the first result, no second group", async () => {
  const db = mcpDb();
  const first = await tools(db)("create_post", args());
  const again = await tools(db)("create_post", args());
  assert.equal(again.structuredContent.group.group_id, first.structuredContent.group.group_id);
  assert.equal(again.structuredContent.replayed, true);
  assert.match(again.content[0].text, /^This is the stored result of an earlier call with the same idempotency_key; no new post was created\./);
  assert.equal(db.tables.scheduled_posts.length, 1);
});

test("retry with a new key: duplicate_post names the existing post and points at get_post", async () => {
  const db = mcpDb();
  const first = await tools(db)("create_post", args());
  const dup = await tools(db)("create_post", args({ idempotency_key: "key-0002-abcdef" }));
  assert.equal(dup.structuredContent.error.code, "duplicate_post");
  assert.equal(dup.structuredContent.error.details.existing_post_id, first.structuredContent.group.posts[0].id);
  assert.match(dup.content[0].text, /get_post with post_id = error\.details\.existing_post_id/);
  assert.equal(db.tables.scheduled_posts.length, 1);
});

test("the same video on a second X account: refused without pointing at the other account's post", async () => {
  const db = mcpDb();
  await tools(db)("create_post", args({ targets: [{ account_id: A.x1 }] }));
  const out = await tools(db)("create_post", args({ targets: [{ account_id: A.x2 }], idempotency_key: "key-0003-abcdef" }));
  assert.equal(out.structuredContent.error.code, "x_duplicate_across_accounts");
  assert.equal("existing_post_id" in (out.structuredContent.error.details ?? {}), false);
  assert.doesNotMatch(out.content[0].text, /get_post/);
  assert.equal(db.tables.scheduled_posts.length, 1);
});

test("no key, or a different body under the same key, is refused", async () => {
  const db = mcpDb();
  const { idempotency_key, ...noKey } = args();
  const missing = await tools(db)("create_post", noKey);
  assert.deepEqual([missing.structuredContent.error.code, missing.structuredContent.error.details.issues[0].path], ["validation_failed", "idempotency_key"]);
  await tools(db)("create_post", args());
  const conflict = await tools(db)("create_post", args({ caption: "Different" }));
  assert.equal(conflict.structuredContent.error.code, "idempotency_conflict");
  assert.match(conflict.content[0].text, /A new post needs a new idempotency_key/);
});

test("an invented account id is account_not_allowed with the list_accounts hint; nothing is written", async () => {
  const db = mcpDb();
  for (const account_id of ["00000000-0000-4000-8000-0000000abcde", A.mateBsky, A.foreignBsky]) {
    const out = await tools(db)("create_post", args({ targets: [{ account_id }] }));
    assert.equal(out.structuredContent.error.code, "account_not_allowed", account_id);
    assert.match(out.content[0].text, /list_accounts returns the account ids this key can use\./);
  }
  assert.equal(db.tables.scheduled_posts.length, 0);
});

test("a platform name instead of an id is validation_failed at targets.0.account_id", async () => {
  const out = await tools(mcpDb())("create_post", args({ targets: [{ account_id: "instagram" }] }));
  assert.deepEqual([out.structuredContent.error.code, out.structuredContent.error.details.issues[0].path], ["validation_failed", "targets.0.account_id"]);
});

test("identity fields in the arguments are refused", async () => {
  const out = await tools(mcpDb())("create_post", { ...args(), user_id: U.mate });
  assert.equal(out.structuredContent.error.code, "validation_failed");
});

test("TikTok choices keep their own code; a platform that is off says why; read keys can't create", async () => {
  const preview = toolHarness(mcpDb(), "src/lib/mcp/tools/postsWrite.ts", "POST_WRITE_TOOLS", { env: { ...ENV, API_PREVIEW_TEAM_IDS: T.team } });
  const tt = await preview("create_post", args({ targets: [{ account_id: A.tt, settings: { privacy_level: "SELF_ONLY" } }] }));
  assert.equal(tt.structuredContent.error.code, "tiktok_choices_made_at_approval");
  assert.match(tt.content[0].text, /TikTok choices are made by a person on the approval page/);
  const off = await tools(mcpDb())("create_post", args({ title: "T", targets: [{ account_id: A.yt }] }));
  assert.equal(off.structuredContent.error.code, "platform_disabled");
  assert.match(off.structuredContent.error.message, /^YouTube posting through AI apps and the API is not open yet/);
  const ro = await tools(mcpDb())("create_post", args(), mcpActor({ mode: "read" }));
  assert.equal(ro.structuredContent.error.code, "forbidden_mode");
});

const P = id(3500), G = id(3501);
const stored = (over = {}) => ({ id: P, group_id: G, team_id: T.team, user_id: U.me, upload_id: UP.ready, provider: "instagram",
  platform_account_id: A.ig, status: "scheduled", title: "", description: "old", privacy_status: "private", scheduled_for: iso(NOW + HOUR),
  needs_choices: [], source: "mcp", pending_since: null, approved_at: iso(NOW - HOUR), approved_by: U.me, created_at: iso(NOW - 2 * HOUR), ...over });

test("update_post: a caption edit on a scheduled Instagram post goes back to approval and says where", async () => {
  const out = await tools(mcpDb({ scheduled_posts: [stored()] }))("update_post", { post_id: P, caption: "new" });
  assert.equal(out.structuredContent.status, "pending_approval");
  assert.match(out.content[0].text, new RegExp(`^Post ${P} updated; it is waiting for approval\\. Nothing is published until it is approved at`));
  const empty = await tools(mcpDb({ scheduled_posts: [stored()] }))("update_post", { post_id: P });
  assert.equal(empty.structuredContent.error.code, "validation_failed");
});

test("update_post: an auto key's text edit on a scheduled Bluesky post stays scheduled; any edit of a pending post restarts its window", async () => {
  const db = mcpDb({ scheduled_posts: [stored({ provider: "bluesky", platform_account_id: A.bsky })] });
  const out = await tools(db)("update_post", { post_id: P, description: "new" }, mcpActor({ mode: "auto" })); // description = caption
  assert.deepEqual([out.structuredContent.status, out.structuredContent.approval_required, out.structuredContent.caption], ["scheduled", false, "new"]);
  assert.deepEqual([db.tables.scheduled_posts[0].approved_at, db.tables.scheduled_posts[0].approved_by], [null, null]); // no longer approved by a person
  assert.match(out.content[0].text, new RegExp(`^Post ${P} updated; it is scheduled for `));
  const pending = mcpDb({ scheduled_posts: [stored({ status: "pending_approval", pending_since: iso(NOW - 72 * HOUR), approved_at: null, approved_by: null })] });
  await tools(pending)("update_post", { post_id: P, scheduled_for: iso(NOW + 2 * HOUR) });
  assert.deepEqual([pending.tables.scheduled_posts[0].status, pending.tables.scheduled_posts[0].pending_since], ["pending_approval", iso(NOW)]);
});

test("update_post with a prepare key: a new time goes back to approval and says where", async () => {
  const db = mcpDb({ scheduled_posts: [stored()] });
  const out = await tools(db)("update_post", { post_id: P, scheduled_for: iso(NOW + 2 * HOUR) });
  assert.deepEqual([out.structuredContent.status, db.tables.scheduled_posts[0].approved_at], ["pending_approval", null]);
  assert.match(out.content[0].text, new RegExp(`Nothing is published until it is approved at https://clipdash\\.test/approve/${G}`));
});

test("cancel_post deletes; a second cancel finds nothing; what was made on the website needs an auto key", async () => {
  const db = mcpDb({ scheduled_posts: [stored({ status: "pending_approval" })] });
  const out = await tools(db)("cancel_post", { post_id: P });
  assert.deepEqual(out.structuredContent, { id: P, deleted: true });
  assert.equal(out.content[0].text, `Post ${P} was cancelled and deleted.`);
  assert.equal((await tools(db)("cancel_post", { post_id: P })).structuredContent.error.code, "post_not_found");
  const draft = mcpDb({ scheduled_posts: [stored({ status: "draft", source: "web", approved_at: null, approved_by: null })] });
  const refused = await tools(draft)("cancel_post", { post_id: P });
  assert.equal(refused.structuredContent.error.code, "post_not_editable");
  assert.match(refused.content[0].text, /made on the Clip Dash website.*Nothing was deleted/);
  assert.equal(draft.tables.scheduled_posts.length, 1);
  assert.deepEqual((await tools(draft)("cancel_post", { post_id: P }, mcpActor({ mode: "auto" }))).structuredContent, { id: P, deleted: true });
  assert.equal(draft.tables.scheduled_posts.length, 0);
});

test("retry_post: failed only; scheduled for now and one post of the key's allowance spent", async () => {
  const db = mcpDb({ scheduled_posts: [stored({ status: "failed", last_error: "boom", scheduled_for: iso(NOW - 30 * HOUR) })] });
  const out = await tools(db)("retry_post", { post_id: P }, mcpActor({ mode: "auto" }));
  assert.deepEqual([out.structuredContent.status, out.structuredContent.approval_required, db.tables.scheduled_posts[0].scheduled_for], ["scheduled", false, iso(NOW)]);
  assert.equal(out.content[0].text, `Post ${P} is scheduled again for now; the publisher picks it up within a few minutes.`);
  assert.ok(db.calls.some((c) => c.table === "rpc:api_rate_hit" && c.args[0][1].p_bucket === "posts"));
  const no = await tools(mcpDb({ scheduled_posts: [stored()] }))("retry_post", { post_id: P });
  assert.equal(no.structuredContent.error.code, "post_not_retryable");
});

// ── Final fix wave (tasks 5-8 review) ──

test("create_post: a post that will fail says so first, on its own line, so the text cap never drops it (YouTube with no title)", async () => {
  // create_post itself refuses a YouTube target with no title, so the service is stubbed with a group
  // whose YouTube post has none (as the stored row's published_text reports it), after posts with long notes.
  const G2 = id(3900);
  const view = (n, platform, over = {}) => ({ id: id(3900 + n), group_id: G2, platform, status: "pending_approval", scheduled_for: null,
    approval_required: true, approval_url: `https://clipdash.test/approve/${G2}`, warnings: [], published_text: { will_fail: null }, ...over });
  const willFail = "YouTube needs a title, and this post has none, so publishing it would fail. Give it a title.";
  const posts = [
    ...Array.from({ length: 8 }, (_, n) => view(n + 1, "instagram", { warnings: [`Waits for approval. ${"w".repeat(300)}`] })),
    view(9, "youtube", { warnings: ["Waits for approval."], published_text: { will_fail: willFail } }),
  ];
  const group = { group_id: G2, status: "pending_approval", approval_required: true, approval_url: `https://clipdash.test/approve/${G2}`, posts };
  const tool = loadMcp("src/lib/mcp/tools/postsWrite.ts", mcpDb(), { mocks: { "@/lib/services/posts": { createPost: async () => ({ group, replayed: false }) } } }).createPostTool;
  const { text } = await tool.run(mcpActor(), args());
  const lines = text.split("\n");
  assert.equal(lines[1], `- YouTube · id ${id(3909)}: will fail as it stands: ${willFail} Waits for approval.`);
  assert.equal(lines.filter((l) => l.includes(`id ${id(3909)}`)).length, 1, "one line per post");
  assert.ok(text.length <= 2_000, String(text.length));
  assert.match(lines.at(-1), /^… and \d+ more in structuredContent\.group\.posts$/);
});

test("create_post: an auto key with a set time is scheduled for that time, without approval", async () => {
  const at = iso(NOW + 5 * HOUR);
  const out = await tools(mcpDb())("create_post", args({ targets: [{ account_id: A.bsky }], schedule: { type: "at", at } }), mcpActor({ mode: "auto" }));
  assert.deepEqual([out.structuredContent.group.status, out.structuredContent.waiting_for_approval, out.structuredContent.group.posts[0].scheduled_for],
    ["scheduled", false, at]);
  assert.match(out.content[0].text, new RegExp(`, scheduled for ${at.replace(/[.]/g, "\\.")}\\. No approval is needed for these accounts\\.$`));
});

test("update_post on a website draft: post_not_editable, and the hint says who can cancel it", async () => {
  const out = await tools(mcpDb({ scheduled_posts: [stored({ status: "draft", source: "web", approved_at: null, approved_by: null })] }))("update_post", { post_id: P, caption: "new" });
  assert.equal(out.structuredContent.error.code, "post_not_editable");
  assert.match(out.content[0].text, /only a key with mode auto can cancel/);
});

test("update_post that changes nothing says so", async () => {
  const db = mcpDb({ scheduled_posts: [stored()] });
  const out = await tools(db)("update_post", { post_id: P, caption: "old" });
  assert.equal(out.structuredContent.status, "scheduled");
  assert.match(out.content[0].text, new RegExp(`^Post ${P}: nothing changed; it is scheduled for `));
  assert.equal(db.tables.scheduled_posts[0].approved_at, iso(NOW - HOUR), "nothing was written");
});

test("update_post and retry_post results are kept within the result budget", async () => {
  const long = "漢".repeat(30_000); // a Facebook caption may be this long; caption + published text = ~180 KB
  const fb = (over) => stored({ provider: "facebook", platform_account_id: A.fb, description: long, ...over });
  const edited = await tools(mcpDb({ scheduled_posts: [fb()] }))("update_post", { post_id: P, scheduled_for: iso(NOW + 2 * HOUR) });
  assert.notEqual(edited.isError, true, edited.content[0].text);
  assert.equal(edited.structuredContent.text_shortened, true);
  assert.ok(Buffer.byteLength(JSON.stringify(edited), "utf8") <= 65_536);
  const retried = await tools(mcpDb({ scheduled_posts: [fb({ status: "failed", last_error: "boom", scheduled_for: iso(NOW - 30 * HOUR) })] }))("retry_post", { post_id: P });
  assert.notEqual(retried.isError, true, retried.content[0].text);
  assert.equal(retried.structuredContent.text_shortened, true);
  assert.ok(Buffer.byteLength(JSON.stringify(retried), "utf8") <= 65_536);
  // A small result is unchanged and says it was not shortened.
  const small = await tools(mcpDb({ scheduled_posts: [stored()] }))("update_post", { post_id: P, caption: "new" });
  assert.deepEqual([small.structuredContent.caption, small.structuredContent.text_shortened], ["new", false]);
});

test("retry_post with a prepare key: back to approval even though a person approved it before, and the approver is emailed", async () => {
  const db = mcpDb({ scheduled_posts: [stored({ status: "failed", last_error: "boom", scheduled_for: iso(NOW - 30 * HOUR) })] });
  const emails = emailMock();
  const out = await tools(db, emails)("retry_post", { post_id: P });
  assert.deepEqual([out.structuredContent.status, out.structuredContent.approval_required, out.structuredContent.approval_url],
    ["pending_approval", true, `https://clipdash.test/approve/${G}`]);
  assert.match(out.content[0].text, new RegExp(`^Post ${P} is waiting for approval: nothing is published until it is approved at https://clipdash\\.test/approve/${G}\\.`));
  assert.deepEqual(emails.sent.map((m) => m.name), ["sendApprovalNeededEmail"]);
});

test("a text-only post from the website: update_post and retry_post send the person to the website", async () => {
  const text = { upload_id: null, post_type: "text", text_post_content: { body: "Hello" }, source: "web", approved_at: null, approved_by: null };
  const edit = await tools(mcpDb({ scheduled_posts: [stored(text)] }))("update_post", { post_id: P, caption: "new" }, mcpActor({ mode: "auto" }));
  const retry = await tools(mcpDb({ scheduled_posts: [stored({ ...text, status: "failed", last_error: "boom" })] }))("retry_post", { post_id: P });
  assert.deepEqual([edit.structuredContent.error.code, retry.structuredContent.error.code], ["post_not_editable", "post_not_retryable"]);
  for (const out of [edit, retry]) assert.match(out.content[0].text, /text-only post made on the Clip Dash website.*on the Scheduled page of the website/);
});
