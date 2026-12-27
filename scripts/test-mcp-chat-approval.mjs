// Run: node --test scripts/test-mcp-chat-approval.mjs
// Approving in the chat: the real MCP route and website routes on an in-memory database, with an AI app
// that really signed in. Each condition is broken on its own. The ticket's SQL is in test-ai-app-sign-in-sql.mjs.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { root } from "./harness.mjs";
import { A, ENV, UP, id, loadService, plain } from "./apiFixtures.mjs";
import { RAW_KEY, keyRow } from "./mcpFixtures.mjs";
import { post as send, legacySession } from "./mcpClient.mjs";
import { CLAUDE, CLAUDE_CODE, CHATGPT, NOW, ON, SESSION, T, U, iso, sha256, signIn } from "./signInFixtures.mjs";

const PREVIEW = { ...ON, API_PREVIEW_TEAM_IDS: T.team };
const MINUTE = 60_000;
const ONE = "src/app/api/oauth/connections/[id]/route.ts", STOP = "src/app/api/approvals/[groupId]/stop/route.ts", APPROVE = "src/app/api/approvals/[groupId]/approve/route.ts";
const BOXES = { extensions: { "io.modelcontextprotocol/ui": { mimeTypes: ["text/html;profile=mcp-app"] } } };
const KEY_OF = "clipdash/box";
const ALL = [A.bsky, A.x1, A.ig, A.yt, A.tt, A.pin, A.li];
/** What the assistant can read of an answer. */
const readable = (r) => JSON.stringify([r.content, r.structuredContent]);

/** A mailer that accepts everything, and one that does not. */
function mailer(answer = true) {
  const sent = [];
  return { sent, module: new Proxy({}, { get: (_, name) => (typeof name === "string" ? async (...args) => { sent.push({ name, args }); if (answer instanceof Error) throw answer; return answer; } : undefined) }) };
}

async function call(s, key, name, args = {}, caps = BOXES) {
  const _meta = { "io.modelcontextprotocol/protocolVersion": "2026-07-28", "io.modelcontextprotocol/clientInfo": { name: "t", version: "1" }, "io.modelcontextprotocol/clientCapabilities": caps };
  const r = await send(s.mcp, { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args, _meta } }, { authorization: `Bearer ${key}`, "mcp-protocol-version": "2026-07-28", "mcp-method": "tools/call", "mcp-name": name });
  return r.body.result ?? r.body;
}
const allow = (s, c, value = true) => s.page(ONE, "PATCH", { params: { id: c.id }, body: { allow_chat_approval: value } });

/** Claude signed in, the switch on, and a box submitted. → { s, c, box_id, submit, approval } */
async function ready({ env = PREVIEW, app = {}, on = true, caps = BOXES, targets = [{ account_id: A.bsky }], schedule = { type: "now" }, accounts = ALL, emails = mailer(), mode = "prepare", post = {}, seed = {}, prepare } = {}) {
  const s = signIn({ env, emails, seed });
  prepare?.(s);
  const c = await s.connect({ accounts, app, mode });
  if (on) assert.equal((await allow(s, c)).status, 200);
  const box_id = (await call(s, c.access, "open_post_box")).structuredContent.box_id;
  const submit = await call(s, c.access, "box_submit", { box_id, upload_id: UP.ready, caption: "Hello", targets, schedule, ...post }, caps);
  assert.equal(submit.structuredContent?.box?.state, "submitted", readable(submit));
  return { s, c, box_id, submit, approval: submit._meta?.[KEY_OF]?.approval ?? null, emails };
}
const press = (r, over = {}, key = r.c.access) => call(r.s, key, "box_approve", { box_id: r.box_id, ticket: r.approval.ticket, content_version: r.approval.content_version, ...over });
const posts = (s) => s.rows("scheduled_posts");
const refused = (r, reason, s) => {
  assert.notEqual(r.isError, true, readable(r));
  assert.deepEqual([r.structuredContent.approved, r.structuredContent.reason], [0, reason], readable(r));
  assert.match(r.content[0].text, /^Nothing was approved\./);
  assert.ok(posts(s).every((p) => p.status === "pending_approval" && !p.approved_at), "everything still waits");
  assert.ok(!s.rows("api_audit_log").some((a) => a.action === "group_approved"));
};

// ---- It works ----

test("with everything in place the press approves, holds the posts for 5 minutes, writes it down and emails the way to stop them", async () => {
  const r = await ready({ targets: [{ account_id: A.bsky }, { account_id: A.x1 }] });
  assert.match(r.approval.ticket, /^cd_cat_[\w-]{43}$/);
  assert.deepEqual([r.approval.hold_minutes, r.approval.expires_at], [5, iso(NOW + 15 * MINUTE)]);
  assert.deepEqual(r.approval.posts.map((p) => [p.platform, p.account, p.caption, p.scheduled_for === null || Date.parse(p.scheduled_for) <= NOW, p.finish_on_site]), [["bluesky", "bluesky 21", "Hello", true, null], ["x", "x 22", "Hello", true, null]]);
  const [row] = r.s.rows("oauth_chat_tickets");
  assert.deepEqual([row.ticket_hash, row.user_id, row.team_id, row.connection_id, row.group_id, row.content_version, row.used_at ?? null, row.expires_at],
    [sha256(r.approval.ticket), U.me, T.team, r.c.id, r.box_id, r.approval.content_version, null, iso(NOW + 15 * MINUTE)]);
  assert.ok(!JSON.stringify(r.s.db.tables).includes(r.approval.ticket), "only its hash is stored");
  assert.ok(!r.s.logs.join().includes("cd_cat_"));

  r.emails.sent.length = 0;
  const out = await press(r);
  assert.deepEqual([out.structuredContent.approved, out.structuredContent.emailed, out.structuredContent.reason], [2, true, null], readable(out));
  assert.deepEqual(out.structuredContent.box.posts.map((p) => p.state), ["scheduled", "scheduled"]);
  for (const p of posts(r.s)) assert.deepEqual([p.status, p.scheduled_for, p.approved_by], ["scheduled", iso(NOW + 5 * MINUTE), U.me]);
  assert.ok(r.s.rows("oauth_chat_tickets")[0].used_at);
  const log = r.s.rows("api_audit_log").find((a) => a.action === "group_approved");
  assert.deepEqual([log.actor_kind, log.channel, log.connection_id, log.client_id, log.user_id, log.target_id, log.outcome], ["oauth", "mcp", r.c.id, CLAUDE, U.me, r.box_id, "ok"]);
  assert.match(log.detail, /^2 posts approved in the chat, 2 to post in 5 minutes$/);
  const [mail] = r.emails.sent;
  assert.deepEqual([r.emails.sent.length, mail.name, mail.args[0], mail.args[1].appName, mail.args[1].stopUrl], [1, "sendApprovedInChatEmail", "me@example.test", "Claude", `https://clipdash.test/approve/${r.box_id}/stop`]);
  assert.deepEqual(plain(mail.args[1].targets[0]), { platform: "bluesky", account: "bluesky 21", goesOutAt: iso(NOW + 5 * MINUTE) });
});

test("a chosen time is kept, except that nothing goes out within 5 minutes of the press", async () => {
  for (const [at, goes] of [[NOW + 90 * MINUTE, NOW + 90 * MINUTE], [NOW + 3 * MINUTE, NOW + 5 * MINUTE]]) {
    const r = await ready({ schedule: { type: "at", at: iso(at) } });
    assert.equal((await press(r)).structuredContent.approved, 1);
    assert.equal(posts(r.s)[0].scheduled_for, iso(goes));
  }
});

test("a refused or failing email does not undo the approval, and the box is told", async () => {
  for (const answer of [false, new Error("mail is down")]) {
    const r = await ready({ emails: mailer(answer) });
    const out = await press(r);
    assert.deepEqual([out.structuredContent.approved, out.structuredContent.emailed], [1, false]);
    assert.match(out.content[0].text, /can still stop what has not gone out at https:\/\/clipdash\.test\/approve\/[\w-]+\/stop/);
    assert.equal(posts(r.s)[0].status, "scheduled");
  }
});

// ---- Every condition on its own ----

test("no ticket is given out unless every condition holds", async () => {
  const cases = {
    "the switch is off": { on: false },
    "the request does not say it draws boxes": { caps: {} },
    "an app on the person's own computer": { on: false, app: { client_id: CLAUDE_CODE, redirect_uri: "http://localhost:3118/callback" } },
    "only a TikTok post": { targets: [{ account_id: A.tt }] },
  };
  for (const [name, over] of Object.entries(cases)) {
    const r = await ready(over);
    assert.equal(r.approval, null, name);
    assert.equal(r.s.rows("oauth_chat_tickets").length, 0, name);
  }
  // Even if the row said so, by a mistake or by hand.
  const local = await ready({ on: false, app: { client_id: CLAUDE_CODE, redirect_uri: "http://localhost:3118/callback" }, prepare: (s) => {
    const connect = s.connect;
    s.connect = async (o) => { const c = await connect(o); s.connection(c.id).allow_chat_approval = true; return c; };
  } });
  assert.equal(local.approval, null);
  assert.ok((await ready({ app: { client_id: CHATGPT, redirect_uri: "https://chatgpt.com/connector_platform_oauth_redirect" } })).approval, "ChatGPT may, as Claude may");
});

test("an API key never gets a ticket and cannot use one, whatever it sends", async () => {
  const r = await ready({ seed: { api_keys: [keyRow({ mode: "auto" })] } });
  const box_id = (await call(r.s, RAW_KEY, "open_post_box")).structuredContent.box_id;
  const own = await call(r.s, RAW_KEY, "box_submit", { box_id, upload_id: UP.ready, caption: "Mine", targets: [{ account_id: A.fb }], schedule: { type: "now" }, allow_duplicate: true });
  assert.equal(own.structuredContent.box.state, "submitted", readable(own));
  assert.equal(own._meta?.[KEY_OF], undefined);
  refused(await press(r, {}, RAW_KEY), "not_allowed", r.s);
  assert.equal(r.s.rows("oauth_chat_tickets")[0].used_at ?? null, null, "and the ticket is untouched");
});

test("the older protocol says nothing about boxes, so it gets no ticket", async () => {
  const r = await ready({ on: true });
  const old = await legacySession(r.s.mcp, { key: r.c.access });
  const box_id = (await old.call("tools/call", { name: "open_post_box", arguments: {} })).body.result.structuredContent.box_id;
  const made = (await old.call("tools/call", { name: "box_submit", arguments: { box_id, upload_id: UP.ready, caption: "Two", targets: [{ account_id: A.x1 }], schedule: { type: "now" } } })).body.result;
  assert.equal(made.structuredContent.box.state, "submitted", readable(made));
  assert.equal(made._meta?.[KEY_OF]?.approval, undefined);
});

test("what changed after the ticket was given out is caught at the press", async () => {
  const now = {
    "signing in was switched off": [async (r) => { r.s.off = true; }, null],
    "the switch was turned off": [async (r) => { assert.equal((await allow(r.s, r.c, false)).status, 200); }, "not_allowed"],
    "the app was blocked": [async (r) => { r.s.rows("oauth_clients")[0].blocked_at = iso(NOW); }, null],
    "the app now also returns somewhere else": [async (r) => { r.s.rows("oauth_clients")[0].redirect_uris.push("https://evil.example/callback"); }, "not_allowed"],
    "disconnected": [async (r) => { assert.equal((await r.s.page(ONE, "DELETE", { params: { id: r.c.id } })).status, 200); }, null],
    "read only now": [async (r) => { r.s.connection(r.c.id).mode = "read"; }, "forbidden_mode"],
    "the caption was changed": [async (r) => { const out = await call(r.s, r.c.access, "update_post", { post_id: posts(r.s)[0].id, caption: "Something else" }); assert.notEqual(out.isError, true, readable(out)); }, "changed"],
    "the time was changed": [async (r) => { posts(r.s)[0].scheduled_for = iso(NOW + 60 * MINUTE); }, "changed"],
    "another video file": [async (r) => { r.s.rows("uploads").find((u) => u.id === UP.ready).file_path = "x/other.mp4"; }, "changed"],
    "the account belongs to someone else": [async (r) => { r.s.rows("platform_accounts").find((a) => a.id === A.bsky).user_id = U.mate; }, "changed"],
    "the account was taken off this connection": [async (r) => { r.s.connection(r.c.id).allowed_account_ids = [A.x1]; }, "changed"],
    "the posts were removed": [async (r) => { r.s.db.tables.scheduled_posts = []; }, "changed"],
    "the ticket expired": [async (r) => { r.s.age("oauth_chat_tickets", "expires_at", 15 * MINUTE); }, "ticket"],
  };
  for (const [name, [change, reason]] of Object.entries(now)) {
    const r = await ready();
    await change(r);
    let out;
    if (r.s.off) {
      const s = signIn({ env: { ...PREVIEW, OAUTH_SIGN_IN: "" }, db: r.s.db });
      out = await call(s, r.c.access, "box_approve", { box_id: r.box_id, ticket: r.approval.ticket, content_version: r.approval.content_version });
    } else out = await press(r);
    if (reason === null) assert.ok(out.error && !out.structuredContent, `${name}: the token itself no longer works: ${JSON.stringify(out)}`);
    else if (reason === "forbidden_mode") assert.equal(out.structuredContent.error.code, reason, name);
    else refused(out, reason, r.s);
    assert.ok(posts(r.s).every((p) => p.status === "pending_approval" && !p.approved_at), name);
    assert.ok(!r.emails.sent.some((e) => e.name === "sendApprovedInChatEmail"), name);
  }
});

test("a ticket is for one person, one connection, one box and one content, and a made-up one is nothing", async () => {
  const r = await ready();
  const again = await r.s.connect({ accounts: ALL });
  await allow(r.s, again);
  refused(await press(r, {}, again.access), "ticket", r.s); // the same person's other connection
  const mate = await r.s.connect({ accounts: [A.mateBsky], session: SESSION.mate });
  r.s.connection(mate.id).allow_chat_approval = true;
  refused(await press(r, {}, mate.access), "ticket", r.s);
  refused(await press(r, { content_version: "0".repeat(32) }), "ticket", r.s);
  refused(await press(r, { box_id: id(77) }), "ticket", r.s);
  refused(await press(r, { ticket: `cd_cat_${"A".repeat(43)}` }), "ticket", r.s);
  refused(await press(r, { ticket: "x' or 1=1" }), "ticket", r.s);
  assert.equal(r.s.rows("oauth_chat_tickets")[0].used_at ?? null, null);
  assert.equal((await press(r)).structuredContent.approved, 1, "and the right press still works");
});

test("a ticket works once: a second press, and two presses at the same moment, approve and email once", async () => {
  const r = await ready();
  const out = await Promise.all([press(r), press(r), press(r)]);
  assert.deepEqual(out.map((o) => o.structuredContent.approved).sort(), [0, 0, 1]);
  assert.deepEqual([...new Set(out.map((o) => o.structuredContent.reason).filter(Boolean))], ["ticket"]);
  // Stopped on the website, the posts wait again; the used ticket does not bring them back.
  assert.equal((await r.s.page(STOP, "POST", { params: { groupId: r.box_id } })).body.data.stopped, 1);
  assert.deepEqual([(await press(r)).structuredContent.reason, posts(r.s)[0].status], ["ticket", "pending_approval"]);
  assert.equal(r.emails.sent.filter((e) => e.name === "sendApprovedInChatEmail").length, 1);
});

test("nothing gives out a ticket again: not a second submit, a reload, the status, nor a refused press", async () => {
  const r = await ready();
  const again = await call(r.s, r.c.access, "box_submit", { box_id: r.box_id, upload_id: UP.ready, caption: "Hello", targets: [{ account_id: A.bsky }], schedule: { type: "now" } });
  assert.equal(again.structuredContent.box.state, "submitted");
  const answers = [again, await call(r.s, r.c.access, "box_load", { box_id: r.box_id }), await call(r.s, r.c.access, "box_status", { box_id: r.box_id }), await call(r.s, r.c.access, "get_post", { group_id: r.box_id }), await press(r, { content_version: "0".repeat(32) })];
  for (const a of answers) assert.doesNotMatch(JSON.stringify(a), /cd_cat_|"ticket":"/);
  assert.equal(r.s.rows("oauth_chat_tickets").length, 1);
});

// ---- What stays for the website ----

test("TikTok is never approved in the chat, nor a post that still needs a choice; the others go through and those wait", async () => {
  const r = await ready({ targets: [{ account_id: A.bsky }, { account_id: A.tt }, { account_id: A.pin }, { account_id: A.yt, settings: { privacy_status: "unlisted", made_for_kids: false } }], post: { title: "My title" } });
  const why = Object.fromEntries(r.approval.posts.map((p) => [p.platform, p.finish_on_site]));
  assert.deepEqual(why, { bluesky: null, tiktok: "Finish TikTok on ClipDash", pinterest: "Choose the board on ClipDash", youtube: null });
  const yt = r.approval.posts.find((p) => p.platform === "youtube");
  assert.deepEqual([yt.title, yt.caption, yt.settings.slice(0, 2)], ["My title", "Hello", [{ label: "Who can watch", value: "Unlisted" }, { label: "Made for kids", value: "No" }]]);
  const out = await press(r);
  assert.equal(out.structuredContent.approved, 2, readable(out));
  assert.deepEqual(Object.fromEntries(posts(r.s).map((p) => [p.provider, p.status])), { bluesky: "scheduled", tiktok: "pending_approval", pinterest: "pending_approval", youtube: "scheduled" });
  const row = posts(r.s).find((p) => p.provider === "youtube");
  assert.deepEqual([row.privacy_status, row.youtube_settings.made_for_kids], ["unlisted", false]);
  assert.ok(out.structuredContent.box.approval_url, "the rest still has its page");
  const mail = r.emails.sent.find((e) => e.name === "sendApprovedInChatEmail");
  assert.deepEqual(plain(mail.args[1].targets.map((t) => t.platform)), ["bluesky", "youtube"]);
});

test("a chosen board is shown by name and goes through; board and account names never reach the assistant", async () => {
  const names = { pin: "Secret Pin Profile", li: "Private LinkedIn Person", board: "Hidden Board Name" };
  const prepare = (s) => {
    for (const a of s.rows("platform_accounts")) if (a.id === A.pin || a.id === A.li) a.profile_name = a.id === A.pin ? names.pin : names.li;
    const fetch = s.db.fetch;
    s.db.fetch = async (url, init) => (String(url).startsWith("https://api.pinterest.com/v5/boards") ? Response.json({ items: [{ id: "77", name: names.board }], bookmark: null }) : fetch(url, init));
  };
  const r = await ready({ prepare, post: { title: "T" }, targets: [{ account_id: A.pin, settings: { board_id: "77" } }, { account_id: A.li }] });
  const pin = r.approval.posts.find((p) => p.platform === "pinterest");
  assert.deepEqual([pin.account, pin.settings.find((x) => x.label === "Board")?.value, pin.finish_on_site], [names.pin, names.board, null]);
  const load = await call(r.s, r.c.access, "box_load", { box_id: r.box_id });
  assert.deepEqual([load._meta[KEY_OF].approve_in_box, load._meta[KEY_OF].account_names[A.pin], load.structuredContent.boards_in_box], [true, names.pin, true]);
  const boards = await call(r.s, r.c.access, "box_boards", { account_id: A.pin });
  assert.deepEqual(boards._meta[KEY_OF].boards, [{ id: "77", name: names.board }]);
  const out = await press(r);
  assert.equal(out.structuredContent.approved, 2, readable(out));
  for (const a of [r.submit, load, boards, out]) for (const secret of Object.values(names)) assert.ok(!readable(a).includes(secret), secret);
});

/** Pinterest's board list, which can be made to fail. */
const pinterest = (state) => (s) => {
  const fetch = s.db.fetch;
  s.db.fetch = async (url, init) => (String(url).startsWith("https://api.pinterest.com/v5/boards") ? (state.down ? new Response("no", { status: 503 }) : Response.json({ items: [{ id: "77", name: "My board" }], bookmark: null })) : fetch(url, init));
};
const BSKY_PIN = { post: { title: "T" }, targets: [{ account_id: A.bsky }, { account_id: A.pin, settings: { board_id: "77" } }] };

test("a press approves only the posts that were shown as included, exactly as shown; any difference approves nothing", async () => {
  // Pinterest did not answer while the box was drawn, so its post was not shown; it answers again at the press.
  const state = { down: true };
  const hidden = await ready({ ...BSKY_PIN, prepare: pinterest(state) });
  assert.deepEqual(hidden.approval.posts.map((p) => p.finish_on_site), [null, "Choose the board on ClipDash"]);
  state.down = false;
  refused(await press(hidden), "changed", hidden.s);
  assert.equal((await press(hidden)).structuredContent.reason, "ticket", "and the ticket is used up");
  // The other way round: shown, and gone at the press. The rest does not go out alone.
  const later = { down: false };
  const shown = await ready({ ...BSKY_PIN, prepare: pinterest(later) });
  assert.deepEqual(shown.approval.posts.map((p) => p.finish_on_site), [null, null]);
  later.down = true;
  refused(await press(shown), "changed", shown.s);
  // Another name on the account is another screen.
  const renamed = await ready();
  renamed.s.rows("platform_accounts").find((a) => a.id === A.bsky).profile_name = "someone.else";
  refused(await press(renamed), "changed", renamed.s);
});

test("an account taken off the connection and put back: never approved unless it was shown", async () => {
  const two = { targets: [{ account_id: A.bsky }, { account_id: A.x1 }] };
  // Put back before the press: the screen was right all along.
  const back = await ready(two);
  const before = back.s.connection(back.c.id).allowed_account_ids;
  back.s.connection(back.c.id).allowed_account_ids = before.filter((a) => a !== A.x1);
  back.s.connection(back.c.id).allowed_account_ids = before;
  assert.equal((await press(back)).structuredContent.approved, 2);
  // Off while the box was drawn, back at the press.
  const r = await ready({ ...two, on: false });
  await allow(r.s, r.c);
  const actor = { kind: "oauth", userId: U.me, teamId: T.team, role: "owner", connectionId: r.c.id, clientId: CLAUDE, keyName: "Claude", mode: "prepare", allowedAccountIds: [A.bsky], ip: null, userAgent: null, requestId: "r", channel: "mcp" };
  const review = plain(await r.s.load("src/lib/services/chatApprovals.ts").offerChatApproval(actor, r.box_id, true, 60_000));
  assert.deepEqual(review.posts.map((p) => p.finish_on_site === null), [true, false]);
  refused(await press({ ...r, approval: review }), "changed", r.s);
});

test("the video comes with the ticket, for the box only; without one it can show there is no ticket", async () => {
  const r = await ready();
  assert.match(r.approval.video.url, /\/signed\//);
  assert.ok(!readable(r.submit).includes("/signed/"));
  const none = await ready({ prepare: (s) => {
    const from = s.db.client.storage.from;
    s.db.client.storage.from = (b) => ({ ...from(b), createSignedUrl: async () => ({ data: null, error: { message: "down" } }) });
  } });
  assert.equal(none.approval, null);
  assert.equal(none.s.rows("oauth_chat_tickets").length, 0);
});

test("the box: no Approve without a video that shows, and a video that fails or never comes ends at the website", () => {
  const review = fs.readFileSync(path.join(root, "src/mcp-box/Review.tsx"), "utf8");
  assert.match(review, /<video[^>]*onLoadedData=/);
  assert.match(review, /onError=\{onNoVideo\}/);
  assert.match(review, /disabled=\{busy \|\| !settled \|\| !playable\}/);
  assert.match(review, /VIDEO_WAIT_MS/);
  const box = fs.readFileSync(path.join(root, "src/mcp-box/Box.tsx"), "utf8");
  assert.match(box, /onNoVideo=\{/);
});

test("the approval page's own refusals reach the box only, never the assistant: they name accounts", async () => {
  const prepare = (s) => { s.rows("platform_accounts").find((a) => a.id === A.li).profile_name = "Private LinkedIn Person"; };
  const r = await ready({ prepare, targets: [{ account_id: A.li }] });
  // The account reached its limit for the day meanwhile.
  for (let i = 0; i < 100; i++) posts(r.s).push({ ...posts(r.s)[0], id: id(4001 + i), group_id: id(5001 + i), upload_id: id(6001 + i), status: "scheduled", source: "web", scheduled_for: iso(NOW + MINUTE) });
  const out = await press(r);
  assert.deepEqual([out.structuredContent.approved, out.structuredContent.reason], [0, "refused"], readable(out));
  assert.match(out._meta[KEY_OF].detail, /\w{10}/);
  assert.doesNotMatch(readable(out), /Private LinkedIn Person/);
  assert.ok(!readable(out).includes(out._meta[KEY_OF].detail));
  assert.equal(posts(r.s)[0].status, "pending_approval");
});

test("private platform data goes only to connections that live with Claude or ChatGPT", async () => {
  for (const [app, may] of [[{}, true], [{ client_id: CHATGPT, redirect_uri: "https://chatgpt.com/connector_platform_oauth_redirect" }, true], [{ client_id: CLAUDE_CODE, redirect_uri: "http://localhost:3118/callback" }, false], [{ client_id: "https://cursor.com/oauth/mcp-client.json", redirect_uri: "https://www.cursor.com/agents/mcp/oauth/callback" }, false]]) {
    const s = signIn({ env: PREVIEW });
    const c = await s.connect({ accounts: ALL, app });
    const load = await call(s, c.access, "box_load");
    assert.deepEqual([load.structuredContent.boards_in_box, !!load._meta?.[KEY_OF]?.account_names, load._meta?.[KEY_OF]?.approve_in_box], [may, may, undefined], app.client_id ?? "Claude");
  }
});

// ---- The switch ----

test("only the person can turn it on, on the website; no tool changes it, and no tool or instruction speaks of it", async () => {
  const r = await ready({ on: false });
  const list = async () => (await r.s.page("src/app/api/oauth/connections/route.ts", "GET")).body.data.connections[0];
  assert.deepEqual([(await list()).allow_chat_approval, (await list()).chat_approval_possible], [false, true]);
  assert.equal((await r.s.page(ONE, "PATCH", { params: { id: r.c.id }, body: { allow_chat_approval: true }, session: r.c.access })).status, 401, "an app's own token is not a person");
  assert.equal((await r.s.page(ONE, "PATCH", { params: { id: r.c.id }, body: { allow_chat_approval: true }, origin: "https://evil.example" })).status, 403);
  assert.equal((await list()).allow_chat_approval, false);
  const { TOOLS, listTools, SERVER_INSTRUCTIONS } = r.s.load("src/lib/mcp/server.ts");
  const words = JSON.stringify(listTools(TOOLS)) + SERVER_INSTRUCTIONS;
  assert.doesNotMatch(words, /allow_chat|approv\w* in (the )?chat|turn (it )?on|switch/i);
  for (const f of fs.readdirSync(path.join(root, "src/lib/mcp/tools"))) assert.doesNotMatch(fs.readFileSync(path.join(root, "src/lib/mcp/tools", f), "utf8"), /allow_chat_approval|updateConnection/, f);
  const denied = await call(r.s, r.c.access, "box_approve", { box_id: r.box_id, ticket: `cd_cat_${"A".repeat(43)}`, content_version: "0".repeat(32) });
  assert.doesNotMatch(readable(denied), /setting|switch|turn/i);
});

test("the switch is offered only where it can work", async () => {
  const s = signIn({ env: PREVIEW });
  const local = await s.connect({ accounts: ALL, app: { client_id: CLAUDE_CODE, redirect_uri: "http://localhost:3118/callback" } });
  const read = await s.connect({ accounts: ALL, mode: "read" });
  const mates = await s.connect({ accounts: [A.mateBsky], session: SESSION.mate });
  const list = (await s.page("src/app/api/oauth/connections/route.ts", "GET")).body.data.connections;
  for (const c of [local, read, mates]) assert.equal(list.find((x) => x.id === c.id).chat_approval_possible, false);
});

test("switching it on tells the person by email, as every other way of giving an app more does; switching it off does not", async () => {
  const r = await ready({ on: false });
  r.emails.sent.length = 0;
  await allow(r.s, r.c);
  const [mail] = r.emails.sent;
  assert.deepEqual([r.emails.sent.length, mail?.name, mail?.args[0], mail?.args[1].changed, mail?.args[1].chatApproval], [1, "sendAppConnectedEmail", "me@example.test", true, true]);
  await allow(r.s, r.c); // nothing new
  await allow(r.s, r.c, false);
  assert.equal(r.emails.sent.length, 1);
});

test("Settings knows whether approved posts of an app still go out, so it can say so only when it is true", async () => {
  const r = await ready();
  const has = async () => (await r.s.page("src/app/api/oauth/connections/route.ts", "GET")).body.data.connections.find((c) => c.id === r.c.id).has_approved_posts;
  assert.equal(await has(), false, "waiting is not approved");
  await press(r);
  assert.equal(await has(), true);
  assert.equal((await allow(r.s, r.c, false)).body.data.has_approved_posts, true);
  await r.s.page(STOP, "POST", { params: { groupId: r.box_id } });
  assert.equal(await has(), false);
  const page = fs.readFileSync(path.join(root, "src/components/settings/ConnectedApps.tsx"), "utf8");
  assert.equal(page.match(/<StillGoingOut /g)?.length, 2, "beside Disconnect and beside the switch");
  assert.match(page, /has_approved_posts/);
});

// ---- Stopping ----

test("the email's page: opening it changes nothing; the button sends back what has not gone out; only its owner", async () => {
  const r = await ready({ targets: [{ account_id: A.bsky }, { account_id: A.x1 }, { account_id: A.tt }] });
  await press(r);
  const at = (o = {}) => ({ params: { groupId: r.box_id }, ...o });
  const before = JSON.stringify(r.s.db.tables);
  const view = await r.s.page(STOP, "GET", at());
  assert.equal(view.status, 200);
  assert.deepEqual(view.body.data.posts.map((p) => [p.platform, p.state]), [["bluesky", "scheduled"], ["x", "scheduled"], ["tiktok", "waiting"]]);
  assert.equal(JSON.stringify(r.s.db.tables), before);
  for (const session of [SESSION.mate, SESSION.outsider]) for (const method of ["GET", "POST"]) assert.equal((await r.s.page(STOP, method, at({ session }))).status, 404);
  assert.equal((await r.s.page(STOP, "POST", at({ session: r.c.access }))).status, 401, "nor the app");
  posts(r.s).find((p) => p.provider === "x").status = "posting"; // already going out
  const stopped = await r.s.page(STOP, "POST", at());
  assert.deepEqual([stopped.body.data.stopped, stopped.body.data.posts.map((p) => p.state)], [1, ["waiting", "going_out", "waiting"]]);
  const b = posts(r.s).find((p) => p.provider === "bluesky");
  assert.deepEqual([b.status, b.approved_at, b.approved_by, b.description], ["pending_approval", null, null, "Hello"]);
  const log = r.s.rows("api_audit_log").at(-1);
  assert.deepEqual([log.action, log.actor_kind, log.target_id], ["group_stopped", "web", r.box_id]);
  assert.equal((await r.s.page(STOP, "POST", at())).body.data.stopped, 0);
  assert.equal((await r.s.page(STOP, "GET", { params: { groupId: "not-an-id" } })).status, 404);
});

test("approving on the website is as it was: now means now, and the log says the person did it there", async () => {
  const r = await ready({ on: false });
  const view = await r.s.page("src/app/api/approvals/[groupId]/route.ts", "GET", { params: { groupId: r.box_id } });
  const out = await r.s.page(APPROVE, "POST", { params: { groupId: r.box_id }, body: { content_version: view.body.data.content_version, choices: {} } });
  assert.equal(out.status, 200, JSON.stringify(out.body));
  assert.equal(posts(r.s)[0].scheduled_for, iso(NOW));
  const log = r.s.rows("api_audit_log").find((a) => a.action === "group_approved");
  assert.deepEqual([log.actor_kind, log.channel, log.detail], ["web", null, "1 post approved, 1 to post now"]);
});

test("an app that may publish by itself cannot cut the 5 minutes short", async () => {
  for (const mode of ["auto", "prepare"]) {
    const r = await ready({ mode, targets: [{ account_id: A.ig }] });
    assert.equal((await press(r)).structuredContent.approved, 1);
    const [p] = posts(r.s);
    const move = async (at) => { const out = await call(r.s, r.c.access, "update_post", { post_id: p.id, scheduled_for: iso(at) }); assert.notEqual(out.isError, true, readable(out)); };
    if (mode === "auto") {
      await move(NOW + 60 * MINUTE);
      assert.equal(posts(r.s)[0].status, "scheduled");
    }
    await move(NOW + 2 * MINUTE);
    assert.deepEqual([posts(r.s)[0].status, posts(r.s)[0].approved_at], ["pending_approval", null], mode);
  }
});

// ---- Who answers for an edited automatic post ----

test("an automatic post whose text an app changed is that app's from then on: disconnecting it stops the post", async () => {
  const s = signIn({ env: PREVIEW, seed: { api_keys: [keyRow({ mode: "auto" })] } });
  const editor = await s.connect({ accounts: ALL, mode: "auto" });
  const at = iso(NOW + 120 * MINUTE);
  const make = async (key, n) => (await call(s, key, "create_post", { upload_id: UP.ready, caption: "Hello", targets: [{ account_id: A.bsky }], schedule: { type: "at", at }, idempotency_key: `edit-000${n}-abc`, allow_duplicate: true })).structuredContent.group.posts[0].id;
  const row = (pid) => posts(s).find((p) => p.id === pid);
  const claim = (pid) => loadService("src/lib/services/claimApproval.ts", s.db, { env: PREVIEW }).approvalAtClaim({ ...structuredClone(row(pid)), status: "posting" }, { status: "scheduled" }, false);

  const first = await make(RAW_KEY, 1);
  assert.deepEqual([row(first).status, row(first).created_by_key_id, "created_by_connection_id" in row(first)], ["scheduled", keyRow().id, false]);
  // A new time is not new content: whoever made the post still answers for it.
  await call(s, editor.access, "update_post", { post_id: first, scheduled_for: iso(NOW + 180 * MINUTE) });
  assert.equal(row(first).created_by_key_id, keyRow().id);
  const edited = await call(s, editor.access, "update_post", { post_id: first, caption: "Changed by the app" });
  assert.equal(edited.structuredContent.post?.status ?? row(first).status, "scheduled", readable(edited));
  assert.deepEqual([row(first).created_by_key_id, row(first).created_by_client_id, row(first).created_by_connection_id], [null, CLAUDE, editor.id]);
  assert.equal(await claim(first), "publish");

  // And the other way round: a key that edits an app's post.
  const second = await make(editor.access, 2);
  assert.equal(row(second).created_by_connection_id, editor.id);
  await call(s, RAW_KEY, "update_post", { post_id: second, caption: "Changed by the key" });
  assert.deepEqual([row(second).created_by_key_id, row(second).created_by_client_id, row(second).created_by_connection_id], [keyRow().id, null, null]);

  assert.equal((await s.page(ONE, "DELETE", { params: { id: editor.id } })).status, 200);
  row(first).status = row(second).status = "posting";
  assert.equal(await claim(first), "pending_approval");
  assert.equal(await claim(second), "publish");
});

test("on a database without the new script an API key's edit never names the new column", async () => {
  const s = signIn({ env: { ...ENV }, seed: { api_keys: [keyRow({ mode: "auto" })] } });
  const made = await call(s, RAW_KEY, "create_post", { upload_id: UP.ready, caption: "Hello", targets: [{ account_id: A.bsky }], schedule: { type: "at", at: iso(NOW + 120 * MINUTE) }, idempotency_key: "edit-0001-abc" }, {});
  s.db.calls.length = 0;
  const out = await call(s, RAW_KEY, "update_post", { post_id: made.structuredContent.group.posts[0].id, caption: "New" }, {});
  assert.notEqual(out.isError, true, readable(out));
  assert.deepEqual([posts(s)[0].status, posts(s)[0].created_by_key_id, "created_by_connection_id" in posts(s)[0]], ["scheduled", keyRow().id, false]);
});

// ---- Words ----

test("what a signed-in app reads never calls its connection a key", async () => {
  const s = signIn({ env: PREVIEW });
  const r7 = () => s.load("src/lib/postBox/boxId.ts").newBoxId();
  const c = await s.connect({ accounts: ALL }), ro = await s.connect({ accounts: ALL, mode: "read" });
  const { TOOLS, listTools } = s.load("src/lib/mcp/server.ts");
  for (const t of listTools(TOOLS)) assert.doesNotMatch(t.description, /\bthis( API)? key\b|\bkey in mode\b|\bthe key's\b/i, t.name);
  const body = { upload_id: UP.ready, caption: "Hello", targets: [{ account_id: A.bsky }, { account_id: A.mateBsky }], schedule: { type: "now" } };
  for (const key of [c.access, ro.access]) for (const [name, args] of [["get_workspace", {}], ["list_accounts", {}], ["validate_post", body], ...(key === c.access ? [["box_submit", { box_id: r7(), ...body }]] : [])]) {
    const out = await call(s, key, name, args);
    assert.doesNotMatch(out.content[0].text + JSON.stringify(out.structuredContent.targets ?? out.structuredContent.problems ?? ""), /\bkey\b/i, name);
  }
});
