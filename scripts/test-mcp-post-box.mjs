// Run: node --test scripts/test-mcp-post-box.mjs
// The box in the chat, server side: its tools, that it only ever prepares posts and does so once, that private
// platform data stays out of what an assistant reads, and the resource itself.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { root } from "./harness.mjs";
import { emailMock, plain, id, iso, ENV, T, U, A, UP, NOW, HOUR } from "./apiFixtures.mjs";
import { mcpDb, mcpActor, loadMcp } from "./mcpFixtures.mjs";
import { modern, legacySession, toolCall } from "./mcpClient.mjs";
import { boxHtml } from "./build-mcp-box.mjs";

const GROUP = "src/lib/mcp/tools/postBox.ts";
const PREVIEW = { ...ENV, API_PREVIEW_TEAM_IDS: T.team };
const AUTO = mcpActor({ mode: "auto" });
const TRUST = "@/lib/mcp/ui/trust";
/** The box tools through the real dispatcher. `trusted`: a connection that may see private platform data. */
function tools(db, { env = ENV, emails = emailMock(), trusted } = {}) {
  const mocks = trusted === undefined ? {} : { [TRUST]: { mayShowPrivateData: async () => trusted } };
  const server = loadMcp("src/lib/mcp/server.ts", db, { env, emails, mocks });
  return async (name, args = {}, actor = mcpActor(), ctx) => plain(await server.callTool(server.TOOLS, name, args, async () => actor, ctx));
}
const boxIds = (now) => loadMcp("src/lib/postBox/boxId.ts", mcpDb()).newBoxId(now);
const post = (over = {}) => ({ upload_id: UP.ready, caption: "Hello", targets: [{ account_id: A.bsky }], schedule: { type: "now" }, ...over });
const sc = (r) => { assert.notEqual(r.isError, true, r.content?.[0]?.text); return r.structuredContent; };

// ---- open_post_box ----

test("open_post_box creates nothing, fills in what was said, and tells the assistant what to do where no box can be drawn", async () => {
  const db = mcpDb(); const call = tools(db);
  const before = JSON.stringify(db.tables.scheduled_posts.concat(db.tables.upload_tickets));
  const args = { caption: "Hi", platforms: ["instagram", "x"], time: "2026-12-28T17:00", settings: { youtube: { privacy_status: "public" } } };
  const shown = await call("open_post_box", args, mcpActor(), { drawsBoxes: true });
  const d = sc(shown);
  assert.deepEqual([d.box, d.draft.caption, d.draft.platforms, d.draft.time], ["shown", "Hi", ["instagram", "x", "youtube"], { type: "local", local: "2026-12-28T17:00" }]);
  assert.match(d.box_id, /^[0-9a-f]{8}-[0-9a-f]{4}-7/);
  assert.match(shown.content[0].text, new RegExp(`Nothing has been created.*get_post with group_id ${d.box_id}`));
  assert.match(shown.content[0].text, /Left out: YouTube privacy_status is chosen by the person/);
  assert.doesNotMatch(shown.content[0].text, /create_post/);

  const none = await call("open_post_box", args, mcpActor(), { drawsBoxes: false });
  assert.equal(sc(none).box, "not_supported");
  assert.match(none.content[0].text, /cannot show the Clip Dash box, so nothing opened and nothing was created\. create_post takes the same details.*approval_url/);
  const unsaid = await call("open_post_box", args);
  assert.equal(sc(unsaid).box, "unknown");
  assert.match(unsaid.content[0].text, /If the person sees no box, create_post/);

  assert.equal(JSON.stringify(db.tables.scheduled_posts.concat(db.tables.upload_tickets)), before);
  assert.equal(db.tables.api_audit_log.length, 0);
  assert.equal((await call("open_post_box", args, mcpActor({ mode: "read" }))).structuredContent.error.code, "forbidden_mode");
  // Too much text for one result is refused, not cut: a cut caption would be posted cut.
  const huge = Object.fromEntries(["youtube", "tiktok", "instagram", "facebook", "linkedin", "x"].map((p) => [p, "漢".repeat(5000)]));
  assert.equal((await call("open_post_box", { platform_captions: huge })).structuredContent.error.code, "validation_failed");
});

test("which apps draw boxes: said on every request of the 2026 protocol, unknown in the older one", async () => {
  const route = loadMcp("src/app/api/mcp/route.ts", mcpDb()).POST;
  const ask = async (caps) => {
    const { post: send } = await import("./mcpClient.mjs");
    const { RAW_KEY } = await import("./mcpFixtures.mjs");
    const meta = { "io.modelcontextprotocol/protocolVersion": "2026-07-28", "io.modelcontextprotocol/clientInfo": { name: "t", version: "1" }, "io.modelcontextprotocol/clientCapabilities": caps };
    const r = await send(route, { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "open_post_box", arguments: {}, _meta: meta } },
      { authorization: `Bearer ${RAW_KEY}`, "mcp-protocol-version": "2026-07-28", "mcp-method": "tools/call", "mcp-name": "open_post_box" });
    return r.body.result.structuredContent.box;
  };
  assert.equal(await ask({ extensions: { "io.modelcontextprotocol/ui": { mimeTypes: ["text/html;profile=mcp-app"] } } }), "shown");
  assert.equal(await ask({ extensions: { "io.modelcontextprotocol/ui": {} } }), "not_supported");
  assert.equal(await ask({}), "not_supported");
  const old = await legacySession(route);
  assert.equal((await old.call("tools/call", { name: "open_post_box", arguments: {} })).body.result.structuredContent.box, "unknown");
});

// ---- Submitting ----

test("box_submit always waits for approval, also with an auto key on a platform that publishes by itself", async () => {
  const db = mcpDb(); const emails = emailMock(); const call = tools(db, { emails });
  const box_id = boxIds(NOW);
  // The same request through create_post goes straight out: the difference is the box.
  assert.equal(sc(await call("create_post", { ...post({ allow_duplicate: true }), idempotency_key: "auto-0001-abc" }, AUTO)).group.status, "scheduled");
  const r = sc(await call("box_submit", { box_id, ...post({ allow_duplicate: true }) }, AUTO));
  assert.deepEqual([r.box.state, r.box.posts.map((p) => p.state), r.problems, r.busy], ["submitted", ["waiting"], [], false]);
  assert.equal(r.box.approval_url, `https://clipdash.test/approve/${box_id}`);
  const row = db.tables.scheduled_posts.find((p) => p.group_id === box_id);
  assert.deepEqual([row.status, row.approved_at ?? null, row.source, row.pending_since], ["pending_approval", null, "mcp", iso(NOW)]);
  assert.deepEqual(emails.sent.map((m) => m.name), ["sendApprovalNeededEmail"]);
  // No box tool changes a post that exists.
  for (const s of ["box_load", "box_status"]) await call(s, { box_id }, AUTO);
  assert.equal(row.status, "pending_approval");
});

test("one box makes its posts once: again, at the same time, with other choices, from a reopened chat, and after they are gone", async () => {
  const db = mcpDb(); const call = tools(db);
  const box_id = boxIds(NOW);
  const both = await Promise.all([call("box_submit", { box_id, ...post() }), call("box_submit", { box_id, ...post({ caption: "Other" }) }), call("box_submit", { box_id, ...post() })]);
  assert.equal(db.tables.scheduled_posts.length, 1);
  assert.ok(both.every((r) => !r.isError && (r.structuredContent.box.state === "submitted" || r.structuredContent.busy)), JSON.stringify(both.map((r) => r.structuredContent)));
  const caption = db.tables.scheduled_posts[0].description;
  const later = sc(await call("box_submit", { box_id, ...post({ caption: "Third" }) }));
  assert.deepEqual([later.box.state, db.tables.scheduled_posts.length, db.tables.scheduled_posts[0].description], ["submitted", 1, caption]);
  assert.equal(sc(await call("box_load", { box_id })).box.state, "submitted");

  // Its state is read from the posts, not remembered.
  Object.assign(db.tables.scheduled_posts[0], { status: "scheduled", approved_at: iso(NOW) });
  assert.deepEqual([sc(await call("box_status", { box_id })).posts[0].state, sc(await call("box_status", { box_id })).approval_url], ["scheduled", null]);
  Object.assign(db.tables.scheduled_posts[0], { status: "posted", platform_post_id: "at://x" });
  assert.equal(sc(await call("box_status", { box_id })).posts[0].state, "posted");
  Object.assign(db.tables.scheduled_posts[0], { status: "failed", last_error: "Your plan ended" });
  assert.equal(sc(await call("box_status", { box_id })).posts[0].state, "failed");

  // Rejected on the approval page: the box says so, and pressing again brings nothing back.
  db.tables.scheduled_posts.length = 0;
  assert.equal(sc(await call("box_status", { box_id })).state, "removed");
  assert.equal(sc(await call("box_submit", { box_id, ...post() })).box.state, "removed");
  // Even when the activity log lost its row, the stored answer is not taken for posts that exist.
  db.tables.api_audit_log.length = 0;
  assert.equal(sc(await call("box_submit", { box_id, ...post() })).box.state, "removed");
  assert.equal(db.tables.scheduled_posts.length, 0);
});

test("a box from an old chat, a made-up id and somebody else's posts: closed, and nothing is said about them", async () => {
  const theirs = boxIds(NOW - HOUR), mates = boxIds(NOW - HOUR);
  const row = (group_id, team_id, user_id, account) => ({ id: id(700 + Number(group_id === mates)), group_id, team_id, user_id, upload_id: UP.ready, provider: "bluesky", platform_account_id: account, status: "scheduled", created_at: iso(NOW) });
  const db = mcpDb({ scheduled_posts: [row(theirs, T.otherTeam, U.outsider, A.foreignBsky), row(mates, T.team, U.mate, A.mateBsky)] });
  const call = tools(db);
  for (const box_id of [boxIds(NOW - 25 * HOUR), id(5), theirs, mates, boxIds(NOW + HOUR)]) {
    assert.deepEqual(sc(await call("box_status", { box_id })), { state: "expired", approval_url: null, posts: [] });
    assert.equal(sc(await call("box_submit", { box_id, ...post() })).box.state, "expired");
  }
  assert.equal(db.tables.scheduled_posts.length, 2);
  assert.equal(sc(await call("box_status", { box_id: boxIds(NOW - 23 * HOUR) })).state, "open");
});

test("every problem comes back at once, nothing is made, and the box can be used again", async () => {
  const db = mcpDb(); const call = tools(db, { env: PREVIEW });
  const box_id = boxIds(NOW);
  const r = sc(await call("box_submit", { box_id, ...post({ caption: "a".repeat(290), targets: [{ account_id: A.x1 }, { account_id: A.yt, settings: { nope: 1 } }], schedule: { type: "at", at: "2020-01-01T00:00:00Z" } }) }));
  assert.equal(r.box.state, "open");
  assert.deepEqual(r.problems.map((p) => p.path).sort(), ["schedule.at", "targets.0.caption", "targets.1.settings.nope", "targets.1.title"]);
  assert.equal(db.tables.scheduled_posts.length + db.tables.api_audit_log.length, 0);
  assert.equal(sc(await call("box_submit", { box_id, ...post() })).box.state, "submitted");
  const read = await call("box_submit", { box_id: boxIds(NOW), ...post() }, mcpActor({ mode: "read" }));
  assert.equal(read.structuredContent.error.code, "forbidden_mode");
  assert.equal(sc(await call("box_load", {}, mcpActor({ mode: "read" }))).can_submit, false);
});

test("what the person chose reaches the approval page as suggestions they can still change", async () => {
  const db = mcpDb(); const call = tools(db, { env: PREVIEW });
  const box_id = boxIds(NOW);
  sc(await call("box_submit", { box_id, ...post({ title: "T", targets: [{ account_id: A.yt, settings: { privacy_status: "unlisted", made_for_kids: false } }, { account_id: A.tt }] }) }));
  const approvals = loadMcp("src/lib/services/approvals.ts", db, { env: PREVIEW });
  const view = plain(await approvals.getApprovalView({ kind: "web", userId: U.me, teamId: T.team, role: "owner", ip: null, userAgent: null, requestId: "r" }, box_id));
  const yt = view.rows.find((r) => r.platform === "youtube");
  assert.deepEqual([yt.suggested, yt.needs], [{ privacy_status: "unlisted", made_for_kids: false }, ["privacy_status", "made_for_kids"]]);
  assert.deepEqual(view.rows.find((r) => r.platform === "tiktok").needs, ["tiktok"]);
});

// ---- Private platform data ----

const SECRETS = { pin: "Secret Pin Profile", li: "Private LinkedIn Person", board: "Hidden Board Name", preview: "/signed/" };
function secretDb() {
  const db = mcpDb();
  for (const a of db.tables.platform_accounts) {
    if (a.id === A.pin) Object.assign(a, { profile_name: SECRETS.pin, label: SECRETS.pin });
    if (a.id === A.li) Object.assign(a, { profile_name: SECRETS.li, label: SECRETS.li });
  }
  const fetch = db.fetch;
  db.fetch = async (url, init) => (String(url).startsWith("https://api.pinterest.com/v5/boards") ? Response.json({ items: [{ id: "77", name: SECRETS.board }], bookmark: null }) : fetch(url, init));
  return db;
}

test("board names, real Pinterest and LinkedIn names and preview addresses are never in what an assistant reads, whoever asks", async () => {
  for (const trusted of [true, false, undefined]) {
    const db = secretDb(); const call = tools(db, { env: PREVIEW, trusted });
    const box_id = boxIds(NOW);
    const answers = {
      open: await call("open_post_box", { platforms: ["pinterest"], settings: { pinterest: { board_id: "77" } } }, mcpActor(), { drawsBoxes: true }),
      load: await call("box_load", { box_id }), boards: await call("box_boards", { account_id: A.pin }), video: await call("box_video", { upload_id: UP.ready }),
      submit: await call("box_submit", { box_id, ...post({ title: "T", targets: [{ account_id: A.pin, settings: { board_id: "77" } }, { account_id: A.li }] }) }),
      status: await call("box_status", { box_id }), get: await call("get_post", { group_id: box_id }), accounts: await call("list_accounts"),
    };
    for (const [name, r] of Object.entries(answers)) {
      assert.notEqual(r.isError, true, `${name}: ${r.content[0].text}`);
      const readable = JSON.stringify([r.content, r.structuredContent]);
      for (const secret of Object.values(SECRETS)) assert.ok(!readable.includes(secret), `${name} shows ${secret} (trusted: ${trusted})`);
    }
    // Only _meta carries them, and only for a connection that may have them.
    const meta = (r) => r._meta?.["clipdash/box"] ?? {};
    assert.deepEqual(meta(answers.load).account_names, trusted ? { [A.li]: SECRETS.li, [A.pin]: SECRETS.pin, [A.pin2]: "pinterest 29" } : undefined);
    assert.deepEqual([meta(answers.boards).boards, answers.boards.structuredContent.available], trusted ? [[{ id: "77", name: SECRETS.board }], true] : [undefined, false]);
    assert.equal(answers.load.structuredContent.boards_in_box, trusted === true);
    assert.match(meta(answers.video).preview_url, /\/signed\//);
    if (!trusted) for (const [name, r] of Object.entries(answers)) for (const secret of [SECRETS.pin, SECRETS.li, SECRETS.board]) assert.ok(!JSON.stringify(r).includes(secret), `${name} carries ${secret}`);
  }
});

test("private platform data: never with an API key, and that costs no lookup; signed-in apps: scripts/test-mcp-chat-approval.mjs", async () => {
  const db = mcpDb();
  const { mayShowPrivateData } = loadMcp("src/lib/mcp/ui/trust.ts", db, { env: { ...ENV, OAUTH_SIGN_IN: "on" } });
  assert.equal(await mayShowPrivateData(mcpActor()), false);
  assert.equal(db.calls.length, 0);
});

test("another person's Pinterest account and another team's video are refused", async () => {
  const db = secretDb(); db.tables.platform_accounts.find((a) => a.id === A.pin2).user_id = U.mate;
  const call = tools(db, { trusted: true });
  assert.equal((await call("box_boards", { account_id: A.pin2 })).structuredContent.error.code, "account_not_allowed");
  assert.equal((await call("box_boards", { account_id: A.pin }, mcpActor({ allowedAccountIds: [A.bsky] }))).structuredContent.error.code, "account_not_allowed");
  assert.equal((await call("box_video", { upload_id: UP.foreign })).structuredContent.error.code, "upload_not_found");
  assert.equal((await call("box_video", { upload_id: UP.deleted }))._meta, undefined);
});

test("a very long board list is cut to what one result may hold", async () => {
  const db = secretDb();
  db.fetch = async () => Response.json({ items: Array.from({ length: 250 }, (_, i) => ({ id: String(i), name: "漢".repeat(180) })), bookmark: null });
  const r = await tools(db, { trusted: true })("box_boards", { account_id: A.pin });
  const meta = r._meta["clipdash/box"];
  assert.ok(meta.boards.length > 20 && meta.boards.length < 250);
  assert.equal(meta.more_boards, true);
  assert.ok(Buffer.byteLength(JSON.stringify(r)) < 65_536);
});

// ---- Uploading ----

test("box_upload: a link for one video of up to 1 GB, or what is left of the storage; box_video sees it arrive", async () => {
  const db = mcpDb(); const call = tools(db);
  const link = sc(await call("box_upload"));
  assert.match(link.upload_url, /^https:\/\/clipdash\.test\/drop#/);
  assert.equal(link.max_bytes, 1_073_741_824);
  assert.deepEqual([sc(await call("box_video", { upload_id: link.upload_id })).status, sc(await call("box_video", { upload_id: link.upload_id })).usable], ["pending", false]);
  const full = mcpDb({ uploads: [{ id: id(49), team_id: T.team, user_id: U.me, file_path: "x", file_size: 25 * 1024 ** 3, storage_deleted: false, render_status: null, created_at: iso(NOW) }] });
  assert.equal((await tools(full)("box_upload")).structuredContent.error.code, "storage_limit_reached");
  const nearly = mcpDb({ uploads: [{ id: id(49), team_id: T.team, user_id: U.me, file_path: "x", file_size: 25 * 1024 ** 3 - 510_000_000, storage_deleted: false, render_status: null, created_at: iso(NOW) }] });
  assert.equal(sc(await tools(nearly)("box_upload")).max_bytes, 500_000_000);
});

// ---- The resource and the tool list ----

test("the box is announced, listed and served, with only the storage address allowed and no secret in it", async () => {
  const db = mcpDb();
  const route = loadMcp("src/app/api/mcp/route.ts", db).POST;
  const discover = (await modern(route, "server/discover")).body.result;
  assert.ok(discover.capabilities.extensions["io.modelcontextprotocol/ui"]);
  const legacy = await legacySession(route);
  assert.ok(legacy.init.body.result.capabilities.extensions["io.modelcontextprotocol/ui"] && legacy.init.body.result.capabilities.resources);
  const tool = (await modern(route, "tools/list")).body.result.tools.find((t) => t.name === "open_post_box");
  const uri = tool._meta.ui.resourceUri;
  assert.deepEqual([uri, tool._meta["ui/resourceUri"], tool._meta.ui.visibility], ["ui://clipdash/post-box-v1.html", uri, ["model"]]);
  for (const call of [() => modern(route, "resources/read", { uri }, { headers: { "mcp-name": uri } }), () => legacy.call("resources/read", { uri })]) {
    const [c] = (await call()).body.result.contents;
    assert.equal(c.mimeType, "text/html;profile=mcp-app");
    assert.deepEqual(c._meta.ui.csp, { resourceDomains: ["https://supabase.test"] });
    assert.match(c.text, /^<!doctype html>/);
    assert.doesNotMatch(c.text, /cd_live_[A-Za-z0-9_-]{20}|service_role|SUPABASE|supabase\.co|process\.env/);
  }
  assert.deepEqual(db.calls, [], "the resource and the lists need no database");
});

test("the box's own tools are for the box, say so, and only box_approve can approve", () => {
  const { listTools, TOOLS } = loadMcp("src/lib/mcp/server.ts", mcpDb());
  const own = plain(listTools(TOOLS)).filter((t) => t.name.startsWith("box_"));
  assert.deepEqual(own.map((t) => t.name), ["box_load", "box_video", "box_boards", "box_upload", "box_submit", "box_status", "box_approve"]);
  for (const t of own) {
    const approve = t.name === "box_approve";
    assert.deepEqual(t._meta, { ui: { visibility: ["app"] }, ...(approve ? { "anthropic/requiresUserInteraction": true } : {}) }, t.name);
    assert.match(t.description, /^Used by the Clip Dash box on screen/, t.name);
    assert.deepEqual([t.annotations.openWorldHint, t.annotations.destructiveHint], [approve, approve], t.name);
  }
  for (const file of ["src/lib/mcp/tools/postBox.ts", "src/lib/services/postBox.ts"]) {
    assert.doesNotMatch(fs.readFileSync(path.join(root, file), "utf8"), /from "\.\/approvals"|services\/approvals"|approveGroup\(|api_approve_rows/, file);
  }
});

test("the HTML: one file, nothing loaded from outside, script and style can't be closed early, the same every time", async () => {
  const [a, b] = await Promise.all([boxHtml(), boxHtml()]);
  assert.equal(a, b);
  assert.equal(a.match(/<script/g).length - (a.match(/["'`][^"'`\n]*<script/g) ?? []).length <= 1, true);
  assert.equal(a.match(/<\/script/gi).length, 1);
  assert.equal(a.match(/<\/style/gi).length, 1);
  assert.doesNotMatch(a, /<script[^>]+src=|<link|@import|<!--/);
  assert.ok(a.length < 600_000, `${a.length} characters`);
  for (const file of fs.readdirSync(path.join(root, "src/mcp-box"))) {
    const code = fs.readFileSync(path.join(root, "src/mcp-box", file), "utf8").replace(/\/\/.*$/gm, "");
    assert.doesNotMatch(code, /dangerouslySetInnerHTML|innerHTML|insertAdjacentHTML|document\.write|eval\(|new Function/, file);
  }
});

test("a browser page on another address is still refused, and no setting changes that", async () => {
  for (const env of [ENV, { ...ENV, NODE_ENV: "development" }, { ...ENV, NODE_ENV: "production", BOX_HOST_KEY: "x", MCP_DEV_ORIGIN: "http://127.0.0.1:8790" }]) {
    const { checkOrigin } = loadMcp("src/lib/mcp/auth.ts", mcpDb(), { env });
    for (const origin of ["http://127.0.0.1:8790", "http://localhost:8080", "null"]) {
      assert.equal(checkOrigin(new Request("https://clipdash.test/api/mcp", { method: "POST", headers: { origin } }))?.status, 403, origin);
    }
  }
  // The local test chat leaves the browser's Origin out and answers only on this computer.
  const host = fs.readFileSync(path.join(root, "scripts/box-host/server.mjs"), "utf8");
  assert.match(host, /listen\(PORT, "127\.0\.0\.1"/);
  assert.doesNotMatch(host, /"origin"/);
  for (const dir of ["src/lib/mcp", "src/app/api/mcp"]) for (const f of fs.readdirSync(path.join(root, dir), { recursive: true }).filter((x) => String(x).endsWith(".ts") && !String(x).includes("generated"))) {
    assert.doesNotMatch(fs.readFileSync(path.join(root, dir, String(f)), "utf8"), /box-host|NODE_ENV/, String(f));
  }
});

test("before any newer database change: the box needs only the tables and columns of the first API script", async () => {
  // mcpDb refuses unknown columns in those tables, and scheduled_posts here holds only what existed then.
  const db = mcpDb(); const call = tools(db);
  const box_id = boxIds(NOW);
  sc(await call("box_submit", { box_id, ...post() }));
  const row = db.tables.scheduled_posts[0];
  assert.deepEqual(Object.keys(row).filter((k) => /connection|box|ticket/.test(k)), []);
  await toolCall(loadMcp("src/app/api/mcp/route.ts", db).POST, "box_status", { box_id });
});
