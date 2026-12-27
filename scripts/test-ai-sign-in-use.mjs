// Run: node --test scripts/test-ai-sign-in-use.mjs
// "Sign in with Clip Dash", once connected: where an app's token works (only /api/mcp) and where it
// does not, the approval rules, Settings → Connected apps, and what ends a connection. Real route
// handlers on an in-memory database.
import test from "node:test";
import assert from "node:assert/strict";
import { loadService, A, ENV, HOUR, KEY, UP, id, plain } from "./apiFixtures.mjs";
import { loadModule, nextServer } from "./harness.mjs";
import { RAW_KEY, keyRow } from "./mcpFixtures.mjs";
import { legacySession, modern, toolCall } from "./mcpClient.mjs";
import { CHATGPT, CLAUDE_CODE, CONSENT, NOW, ON, RESOURCE, SESSION, SITE, T, U, iso, sha256, signIn } from "./signInFixtures.mjs";

const accounts = [A.bsky, A.ig];
const LIST = "src/app/api/oauth/connections/route.ts", ONE = "src/app/api/oauth/connections/[id]/route.ts", ALL = "src/app/api/oauth/connections/disconnect-all/route.ts";
const CHAT = { client_id: CHATGPT, redirect_uri: "https://chatgpt.com/connector_platform_oauth_redirect" };
const create = (over = {}) => ({ upload_id: UP.ready, caption: "Hello", targets: [{ account_id: A.bsky }], schedule: { type: "now" }, idempotency_key: "key-0001-abcdef", ...over });
const team = (s) => s.rows("teams").find((t) => t.id === T.team);
const leave = (s, who = U.me) => { s.db.tables.team_members = s.rows("team_members").filter((m) => m.user_id !== who); };
const status = async (s, key) => (await modern(s.mcp, "tools/list", {}, { key })).status;

test("the 401 tells an app where to sign in; with a token that no longer works it says so", async () => {
  const s = signIn();
  const none = await modern(s.mcp, "tools/list", {}, { key: null });
  assert.equal(none.status, 401);
  assert.equal(none.headers.get("www-authenticate"), `Bearer realm="Clip Dash", resource_metadata="${SITE}/.well-known/oauth-protected-resource/api/mcp", scope="clipdash"`);
  for (const key of [`cd_oat_${"x".repeat(43)}`, "cd_oat_short", "sk-other", "eyJhbGciOiJIUzI1NiJ9.e30.x"]) {
    const r = await modern(s.mcp, "tools/list", {}, { key });
    assert.equal(r.status, 401, key);
    assert.match(r.headers.get("www-authenticate"), /error="invalid_token", resource_metadata="https:/);
  }
});

test("a connected app lists the tools and works with only the accounts it was given", async () => {
  const s = signIn();
  const c = await s.connect({ accounts });
  const list = await modern(s.mcp, "tools/list", {}, { key: c.access });
  assert.equal(list.status, 200);
  assert.ok(list.body.result.tools.length >= 13);
  for (const t of list.body.result.tools) assert.deepEqual(t._meta.securitySchemes, [{ type: "oauth2", scopes: ["clipdash"] }], t.name);
  assert.ok(list.body.result.tools.find((t) => t.name === "open_post_box")._meta.ui.resourceUri, "and the box keeps its address");
  const got = await toolCall(s.mcp, "list_accounts", {}, { key: c.access });
  assert.deepEqual(got.structuredContent.accounts.map((a) => a.id).sort(), [...accounts].sort());
  const ws = await toolCall(s.mcp, "get_workspace", {}, { key: c.access });
  assert.deepEqual([ws.structuredContent.key.id, ws.structuredContent.key.name, ws.structuredContent.key.mode], [c.id, "Claude", "prepare"]);
  const session = await legacySession(s.mcp, { key: c.access });
  assert.equal((await session.call("tools/list")).status, 200, "apps on the older protocol too");
  assert.ok(s.connection(c.id).last_used_at);
});

test("prepare can never publish; auto publishes only where a key could; both are marked with the connection, never a key", async () => {
  const s = signIn();
  const prepare = await s.connect({ accounts });
  const waiting = await toolCall(s.mcp, "create_post", create(), { key: prepare.access });
  assert.equal(waiting.structuredContent.group.status, "pending_approval", JSON.stringify(waiting));
  const p = s.rows("scheduled_posts")[0];
  assert.deepEqual([p.source, p.created_by_connection_id, p.created_by_key_id, p.user_id], ["mcp", prepare.id, null, U.me]);
  const auto = await s.connect({ accounts, mode: "auto" });
  const s2 = await toolCall(s.mcp, "create_post", create({ allow_duplicate: true, idempotency_key: "key-0002-abcdef" }), { key: auto.access });
  assert.equal(s2.structuredContent.group.status, "scheduled");
  const ig = await toolCall(s.mcp, "create_post", create({ targets: [{ account_id: A.ig }], idempotency_key: "key-0003-abcdef" }), { key: auto.access });
  assert.equal(ig.structuredContent.group.status, "pending_approval", "Instagram needs a person, whatever the connection may do");
  const audit = s.rows("api_audit_log").filter((x) => x.action === "post_created");
  assert.deepEqual(audit.map((x) => [x.actor_kind, x.key_id, x.connection_id]), [["oauth", null, prepare.id], ["oauth", null, auto.id], ["oauth", null, auto.id]]);
});

test("read only can look and not touch; the answer is a tool error with a way out, not a new sign-in", async () => {
  const s = signIn();
  const c = await s.connect({ accounts, mode: "read" });
  assert.equal((await toolCall(s.mcp, "list_posts", {}, { key: c.access })).isError, undefined);
  for (const [tool, args] of [["create_post", create()], ["create_upload", { filename: "a.mp4", size_bytes: 10, content_type: "video/mp4" }]]) {
    const r = await toolCall(s.mcp, tool, args, { key: c.access });
    assert.equal(r.structuredContent.error.code, "forbidden_mode", tool);
    assert.match(r.content[0].text, /This connection is read only.*\n.*Settings → AI & API/);
    assert.doesNotMatch(r.content[0].text, /\bkey\b/);
  }
  assert.equal(s.rows("scheduled_posts").length + s.rows("upload_tickets").length, 0);
});

test("an account it was not given, a teammate's or a stranger's is refused, in words for a connection", async () => {
  const s = signIn();
  const c = await s.connect({ accounts, mode: "auto" });
  for (const account_id of [A.x1, A.mateBsky, A.foreignBsky]) {
    const r = await toolCall(s.mcp, "create_post", create({ targets: [{ account_id }] }), { key: c.access });
    assert.equal(r.structuredContent.error.code, "account_not_allowed");
    assert.match(r.content[0].text, /not available to this connection/);
  }
});

test("an app's token works on /api/mcp only: not on the REST API, not on the website's routes, and no other token of ours works there", async () => {
  const s = signIn();
  const c = await s.connect({ accounts, mode: "auto" });
  const rest = { "v1/me": "GET", "v1/accounts": "GET", "v1/posts": "GET", "v1/uploads": "POST" };
  const site = { "api-keys": "GET", "api-keys/activity": "GET", "platform-accounts": "GET", "scheduled-posts/create": "POST", "team/invites": "GET", "auth/after-signup": "POST", "oauth/connections": "GET", "oauth/connections/disconnect-all": "POST" };
  for (const token of [c.access, c.refresh, c.code]) {
    for (const [path, method] of [...Object.entries(rest), ...Object.entries(site)]) {
      const route = loadService(`src/app/api/${path}/route.ts`, s.db, { env: ON, mocks: { "@/lib/platformRevoke": {} } });
      const res = await route[method](new Request(`${SITE}/api/${path}`, { method, headers: { authorization: `Bearer ${token}`, origin: SITE, "content-type": "application/json" }, ...(method === "POST" ? { body: "{}" } : {}) }), { params: {} });
      assert.equal(res.status, 401, `${path} ${token.slice(0, 7)}`);
    }
  }
  assert.equal(await status(s, c.refresh), 401);
  assert.equal(await status(s, c.code), 401);
  assert.equal(s.connection(c.id).revoked_at, null);
});

test("API keys work as before, next to connections, also with signing in switched on", async () => {
  const s = signIn({ seed: { api_keys: [keyRow()] } });
  const ws = await toolCall(s.mcp, "get_workspace", {}, { key: RAW_KEY });
  assert.equal(ws.structuredContent.key.id, KEY.mine);
  assert.match((await toolCall(s.mcp, "create_post", create({ targets: [{ account_id: A.mateBsky }] }), { key: RAW_KEY })).content[0].text, /not available to this key/);
  await toolCall(s.mcp, "create_post", create(), { key: RAW_KEY });
  assert.ok(!("created_by_connection_id" in s.rows("scheduled_posts")[0]));
  assert.ok(s.rows("api_audit_log").every((x) => !("connection_id" in x)));
});

test("tokens for another address, run-out and unknown ones: a real 401 at the door", async () => {
  const s = signIn();
  const c = await s.connect({ accounts });
  const reason = async (key) => (await modern(s.mcp, "tools/list", {}, { key })).body.error?.data.reason;
  s.connection(c.id).resource = "https://staging.clipdash.test/api/mcp";
  assert.equal(await reason(c.access), "invalid");
  s.connection(c.id).resource = RESOURCE;
  assert.equal(await reason(c.access), undefined);
  s.age("oauth_tokens", "expires_at", 61 * 60_000, (t) => t.kind === "access");
  assert.equal(await reason(c.access), "expired");
  const fresh = (await s.refresh(c.refresh)).body.access_token;
  assert.equal(await reason(fresh), undefined);
  s.age("oauth_connections", "expires_at", 366 * 24 * HOUR);
  assert.equal(await reason(fresh), "expired", "a connection lasts a year");
});

test("disconnecting, blocking the app or leaving the workspace works on the very next call", async () => {
  const s = signIn();
  const c = await s.connect({ accounts });
  assert.equal(await status(s, c.access), 200);
  assert.equal((await s.page(ONE, "DELETE", { params: { id: c.id } })).status, 200);
  assert.equal(await status(s, c.access), 401);

  const b = await s.connect({ accounts });
  s.rows("oauth_clients")[0].blocked_at = iso(NOW);
  assert.equal(await status(s, b.access), 401);
  s.rows("oauth_clients")[0].blocked_at = null;

  leave(s);
  assert.equal(await status(s, b.access), 401);
  assert.equal(s.connection(b.id).revoked_reason, "left_team", "and the connection is over, also if they come back");
});

test("paused or not enabled: the app stays connected and every call explains itself, so it does not ask to sign in again and again", async () => {
  const s = signIn();
  const c = await s.connect({ accounts });
  team(s).plan_status = "past_due";
  assert.equal(await status(s, c.access), 200);
  const paused = await toolCall(s.mcp, "list_accounts", {}, { key: c.access });
  assert.equal(paused.structuredContent.error.code, "access_paused");
  assert.match(paused.content[0].text, /this connection works again/);
  assert.equal(s.connection(c.id).revoked_at, null);
  team(s).plan_status = "active";
  assert.equal((await toolCall(s.mcp, "list_accounts", {}, { key: c.access })).isError, undefined);
  const off = signIn({ db: s.db, env: { ...ON, API_ACCESS_TEAM_IDS: T.otherTeam } });
  assert.equal(await status(off, c.access), 200);
  assert.equal((await toolCall(off.mcp, "list_accounts", {}, { key: c.access })).structuredContent.error.code, "api_access_disabled");
});

test("refused calls are written down a few times an hour, not every time", async () => {
  const s = signIn();
  const c = await s.connect({ accounts });
  s.connection(c.id).revoked_at = iso(NOW);
  for (let i = 0; i < 25; i++) await status(s, c.access);
  const denied = s.rows("api_audit_log").filter((x) => x.action === "request_denied");
  assert.equal(denied.length, 10);
  assert.deepEqual([denied[0].actor_kind, denied[0].connection_id, denied[0].detail], ["oauth", c.id, "connection_revoked"]);
});

// ── Posts that skipped approval ──────────────────────────────────────────────

const claimed = (connectionId, over = {}) => ({ id: id(700), team_id: T.team, user_id: U.me, group_id: id(701), provider: "bluesky", platform_account_id: A.bsky, status: "posting", source: "mcp",
  created_by_key_id: null, created_by_connection_id: connectionId, approved_at: null, approved_by: null, pending_since: null, needs_choices: [], approval_email_sent_at: null, scheduled_for: iso(NOW), title: "", description: "x", ...over });
async function atClaim(s, row, env = ON) {
  s.db.tables.scheduled_posts = [row];
  const m = loadService("src/lib/services/claimApproval.ts", s.db, { env, emails: s.emails });
  return m.approvalAtClaim(structuredClone(row), { status: "scheduled" }, false);
}

test("an automatic post goes out only while its connection still allows it, checked at the moment of posting", async () => {
  const s = signIn();
  const c = await s.connect({ accounts, mode: "auto" });
  assert.equal(await atClaim(s, claimed(c.id)), "publish");
  const cases = {
    "disconnected": (x) => { x.revoked_at = iso(NOW); }, "changed to prepare": (x) => { x.mode = "prepare"; }, "the account was taken off": (x) => { x.allowed_account_ids = [A.ig]; }, "run out": (x) => { x.expires_at = iso(NOW - 1); },
    "no list of accounts": (x) => { x.allowed_account_ids = null; }, "somebody else's account": (x) => { x.user_id = U.mate; }, "another workspace's connection": (x) => { x.team_id = T.otherTeam; },
  };
  for (const [name, change] of Object.entries(cases)) {
    const row = s.connection(c.id);
    const before = { ...row };
    change(row);
    assert.equal(await atClaim(s, claimed(c.id)), "pending_approval", name);
    assert.equal(s.rows("scheduled_posts")[0].status, "pending_approval", name);
    Object.assign(row, before);
  }
  assert.equal(await atClaim(s, claimed(id(999))), "pending_approval", "a connection that is gone");
  assert.equal(await atClaim(s, claimed(c.id, { created_by_key_id: KEY.mine })), "pending_approval", "a row that names a key as well");
  assert.equal(await atClaim(s, claimed(c.id), { ...ENV }), "pending_approval", "signing in was switched off");
  s.rows("oauth_clients")[0].blocked_at = iso(NOW);
  assert.equal(await atClaim(s, claimed(c.id)), "pending_approval", "the app was blocked");
  s.rows("oauth_clients")[0].blocked_at = null;
  assert.equal(await atClaim(s, claimed(c.id)), "publish");
  assert.equal(await atClaim(s, claimed(c.id, { approved_at: iso(NOW), approved_by: U.me, created_by_connection_id: id(999) })), "publish", "what a person approved goes out");
});

test("a stolen token sends automatic posts back to approval", async () => {
  const s = signIn();
  const c = await s.connect({ accounts, mode: "auto" });
  await s.refresh((await s.refresh(c.refresh)).body.refresh_token);
  s.age("oauth_tokens", "rotated_at", 5 * 60_000);
  await s.refresh(c.refresh);
  assert.equal(await atClaim(s, claimed(c.id)), "pending_approval");
});

// ── Upload links ─────────────────────────────────────────────────────────────

test("an upload link made by a connected app works while the app is connected, and disconnecting expires it", async () => {
  const s = signIn();
  const c = await s.connect({ accounts });
  const made = await toolCall(s.mcp, "create_upload", { filename: "clip.mp4", size_bytes: 1000, content_type: "video/mp4" }, { key: c.access });
  const ticket = s.rows("upload_tickets")[0];
  assert.equal(ticket.actor, `oauth:${c.id}`);
  const token = new URL(made.structuredContent.browser_upload_url).hash.slice(1);
  const drop = async (env = ON) => (await loadService("src/app/api/drop/session/route.ts", s.db, { env }).POST(new Request(`${SITE}/api/drop/session`, { method: "POST", headers: { authorization: `Drop ${token}` } }))).status;
  assert.equal(await drop(), 200);
  assert.equal(await drop({ ...ENV }), 410, "not while signing in is switched off");
  s.rows("oauth_clients")[0].blocked_at = iso(NOW);
  assert.equal(await drop(), 410);
  s.rows("oauth_clients")[0].blocked_at = null;
  await s.page(ONE, "DELETE", { params: { id: c.id } });
  assert.equal(s.rows("upload_tickets")[0].status, "expired");
  assert.equal(await drop(), 410);
});

// ── Settings ─────────────────────────────────────────────────────────────────

test("the list: a person's own apps; owners and admins see the workspace's; nobody sees a token", async () => {
  const s = signIn();
  const mine = await s.connect({ accounts });
  const mates = await s.connect({ accounts: [A.mateBsky], session: SESSION.mate, app: CHAT });
  await s.open(); // opened, never answered
  const owner = await s.page(LIST, "GET");
  assert.deepEqual(owner.body.data.connections.map((c) => [c.id, c.app_name, c.is_mine]).sort(), [[mine.id, "Claude", true], [mates.id, "ChatGPT", false]].sort());
  const view = owner.body.data.connections.find((c) => c.id === mine.id);
  assert.deepEqual([view.mode, view.account_ids, view.return_host, view.other_workspace, view.allow_chat_approval], ["prepare", accounts, "claude.ai", null, false]);
  assert.ok(view.connected_at && view.expires_at);
  const member = await s.page(LIST, "GET", { session: SESSION.mate });
  assert.deepEqual(member.body.data.connections.map((c) => c.id), [mates.id]);
  assert.equal((await s.page(LIST, "GET", { session: SESSION.outsider })).body.data.connections.length, 0);
  assert.equal((await s.page(LIST, "GET", { session: null })).status, 401);
  assert.doesNotMatch(JSON.stringify(owner.body), /hash|cd_o|SECRET|client_id/);
});

test("a connection in another workspace is listed with its name, and can be disconnected but not changed there", async () => {
  const s = signIn();
  const c = await s.connect({ accounts });
  s.rows("team_members").push({ team_id: T.otherTeam, user_id: U.me, role: "member", joined_at: iso(NOW) }); // now working there
  const list = (await s.page(LIST, "GET")).body.data.connections;
  assert.deepEqual(list.map((x) => [x.id, x.other_workspace]), [[c.id, "Studio"]]);
  assert.equal((await s.page(ONE, "PATCH", { params: { id: c.id }, body: { mode: "read" } })).status, 404);
  assert.equal((await s.page(ONE, "DELETE", { params: { id: c.id } })).status, 200);
});

test("changing access works at once; giving more needs the agreement again, giving less does not", async () => {
  const s = signIn();
  const c = await s.connect({ accounts: [A.bsky, A.ig] });
  const patch = (body, opts = {}) => s.page(ONE, "PATCH", { params: { id: c.id }, body, ...opts });
  assert.equal((await patch({ mode: "read", account_ids: [A.bsky] })).status, 200);
  assert.deepEqual([s.connection(c.id).mode, s.connection(c.id).allowed_account_ids], ["read", [A.bsky]]);
  assert.equal((await toolCall(s.mcp, "create_post", create(), { key: c.access })).structuredContent.error.code, "forbidden_mode", "no new sign-in needed");
  for (const [body, code] of [
    [{ mode: "prepare" }, "consent_missing"], [{ account_ids: [A.bsky, A.x1] }, "consent_missing"], [{ mode: "auto", consent: CONSENT }, "auto_consent_missing"], [{ mode: "auto", auto_consent: true }, "consent_missing"],
    [{ account_ids: [] }, "no_accounts"], [{ account_ids: [A.mateBsky], consent: CONSENT }, "account_not_yours"], [{ mode: "admin" }, "bad_mode"], [{ allow_chat_approval: "yes" }, "bad_request"],
  ]) assert.equal((await patch(body)).body.error.code, code, JSON.stringify(body));
  assert.equal(s.connection(c.id).mode, "read");
  assert.equal((await patch({ mode: "auto", account_ids: [A.bsky, A.x1], consent: CONSENT, auto_consent: true })).status, 200);
  assert.deepEqual([s.connection(c.id).mode, s.connection(c.id).allowed_account_ids], ["auto", [A.bsky, A.x1]]);
  assert.deepEqual(s.rows("api_audit_log").slice(-2).map((x) => [x.action, x.detail]), [["ai_consent", `text version ${CONSENT}, Claude`], ["connection_updated", "Claude: access read to auto, 2 accounts"]]);
  const before = s.rows("api_audit_log").length;
  assert.equal((await patch({})).status, 200);
  assert.equal(s.rows("api_audit_log").length, before, "nothing changed, nothing written");
  for (const field of ["user_id", "team_id", "client_id", "revoked_at", "expires_at", "resource"]) await patch({ [field]: "x" });
  assert.deepEqual([s.connection(c.id).user_id, s.connection(c.id).resource], [U.me, RESOURCE]);
});

test("giving an app more in Settings sends the same notice as connecting it; giving it less, or nothing new, sends none", async () => {
  const s = signIn();
  const c = await s.connect({ accounts: [A.bsky, A.ig] });
  s.emails.sent.length = 0;
  const patch = (body) => s.page(ONE, "PATCH", { params: { id: c.id }, body });
  await patch({ account_ids: [A.bsky] });
  await patch({ mode: "read" });
  await patch({});
  await patch({ mode: "auto" }); // refused: no agreement
  assert.equal(s.emails.sent.length, 0);
  await patch({ mode: "prepare", consent: CONSENT });
  await patch({ account_ids: [A.bsky, A.x1], consent: CONSENT });
  await patch({ mode: "auto", consent: CONSENT, auto_consent: true });
  assert.deepEqual(plain(s.emails.sent.map((e) => [e.name, e.args[0], e.args[1].appName, e.args[1].workspace, e.args[1].access, e.args[1].accounts.length, e.args[1].changed])), [
    ["sendAppConnectedEmail", "me@example.test", "Claude", "Studio", "prepare", 1, true],
    ["sendAppConnectedEmail", "me@example.test", "Claude", "Studio", "prepare", 2, true],
    ["sendAppConnectedEmail", "me@example.test", "Claude", "Studio", "auto", 2, true]]);
});

test("only the person can change their connection; owners and admins can disconnect it; others can do neither", async () => {
  const s = signIn();
  const mates = await s.connect({ accounts: [A.mateBsky], session: SESSION.mate });
  const mine = await s.connect({ accounts });
  const at = (i) => ({ params: { id: i } });
  assert.equal((await s.page(ONE, "PATCH", { ...at(mates.id), body: { mode: "read" } })).status, 404, "not even the owner");
  assert.equal((await s.page(ONE, "DELETE", { ...at(mine.id), session: SESSION.mate })).status, 404);
  assert.equal((await s.page(ONE, "DELETE", { ...at(mine.id), session: SESSION.outsider })).status, 404);
  assert.equal((await s.page(ONE, "DELETE", { ...at(mine.id), origin: "https://evil.example" })).status, 403);
  for (const bad of ["x", id(12345)]) assert.equal((await s.page(ONE, "DELETE", at(bad))).status, 404);
  assert.equal((await s.page(ONE, "DELETE", at(mates.id))).status, 200);
  assert.equal(s.connection(mates.id).revoked_reason, "admin");
  assert.equal((await s.page(ONE, "DELETE", at(mates.id))).status, 404, "already over");
  const written = s.rows("api_audit_log").at(-1);
  assert.deepEqual([written.action, written.user_id, written.connection_id], ["connection_revoked", U.mate, mates.id], "it is in the activity of the person it belonged to");
});

test("activity shows what an app did under the app's name", async () => {
  const s = signIn();
  const c = await s.connect({ accounts });
  await toolCall(s.mcp, "create_post", create(), { key: c.access });
  const events = (await s.page("src/app/api/api-keys/activity/route.ts", "GET")).body.data.events;
  assert.deepEqual(events.map((e) => [e.action, e.key_name]), [["post_created", "Claude"], ["connection_created", null], ["ai_consent", null]]);
});

test("the approval page and the email name the app", async () => {
  const s = signIn();
  const c = await s.connect({ accounts });
  const made = await toolCall(s.mcp, "create_post", create(), { key: c.access });
  const v = await s.page("src/app/api/approvals/[groupId]/route.ts", "GET", { params: { groupId: made.structuredContent.group.group_id } });
  assert.deepEqual(v.body.data?.created_by, { source: "mcp", key_name: "Claude", app: true });
  assert.equal(s.emails.sent.at(-1).args[1].keyName, "Claude");
});

// ── What ends connections ────────────────────────────────────────────────────

test("a password reset disconnects every app of that person, in every workspace, and nobody else's; API keys stay", async () => {
  const s = signIn({ seed: { api_keys: [keyRow()] } });
  const [a, b, mates] = [await s.connect({ accounts }), await s.connect({ accounts, app: CHAT }), await s.connect({ accounts: [A.mateBsky], session: SESSION.mate })];
  s.connection(b.id).team_id = T.otherTeam;
  const res = await s.page(ALL, "POST", { body: { reason: "password_reset" } });
  assert.deepEqual([res.status, res.body.data], [200, { disconnected: 2 }]);
  assert.deepEqual([a, b, mates].map((c) => s.connection(c.id).revoked_reason), ["password_reset", "password_reset", null]);
  assert.equal(s.rows("api_keys")[0].revoked_at, null);
  assert.equal((await s.page(ALL, "POST", { body: { reason: "password_reset" } })).body.data.disconnected, 0);
  assert.equal((await s.page(ALL, "POST", { body: {}, origin: "https://evil.example" })).status, 403);
});

test("being removed from a workspace, or leaving it, disconnects the apps connected to it, and only those", async () => {
  for (const [file, method, url, session] of [
    ["src/app/api/team/invite/route.ts", "DELETE", `${SITE}/api/team/invite?userId=${U.mate}`, SESSION.me],
    ["src/app/api/team/leave/route.ts", "POST", `${SITE}/api/team/leave`, SESSION.mate],
  ]) {
    const s = signIn();
    const [gone, elsewhere, stays] = [await s.connect({ accounts: [A.mateBsky], session: SESSION.mate }), await s.connect({ accounts: [A.mateBsky], session: SESSION.mate }), await s.connect({ accounts })];
    s.connection(elsewhere.id).team_id = T.otherTeam;
    const res = await s.load(file)[method](new Request(url, { method, headers: { authorization: `Bearer ${session}` } }));
    assert.equal(res.status, 200, await res.clone().text());
    assert.deepEqual([gone, elsewhere, stays].map((c) => s.connection(c.id).revoked_reason), ["left_team", null, null], method);
  }
});

test("nightly cleanup: what is over goes, what is in use or could still matter stays", async () => {
  const DAY = 24 * HOUR;
  const s = signIn();
  const live = await s.connect({ accounts });
  const app = (await s.register(["https://grok.com/connectors-oauth-exchange-code/"])).body.client_id;
  const used = (await s.register(["http://localhost:1/callback"])).body.client_id;
  const local = await s.connect({ accounts, app: { client_id: used, redirect_uri: "http://localhost:9/callback" } });
  for (const c of s.rows("oauth_clients")) c.created_at = iso(NOW - 8 * DAY);
  const row = (n, over) => ({ ...s.connection(live.id), id: id(800 + n), client_id: "old", ...over });
  s.rows("oauth_connections").push(row(1, { activated_at: null, created_at: iso(NOW - 2 * DAY) }), row(2, { revoked_at: iso(NOW - 91 * DAY) }), row(3, { revoked_at: iso(NOW - 80 * DAY) }), row(4, { expires_at: iso(NOW - 91 * DAY) }));
  s.rows("oauth_requests").push({ request_hash: "old", expires_at: iso(NOW - 2 * DAY) });
  s.rows("oauth_codes").push({ code_hash: "old", expires_at: iso(NOW - 2 * DAY) });
  s.rows("oauth_tokens").push({ token_hash: "a-old", kind: "access", expires_at: iso(NOW - 2 * DAY) }, { token_hash: "a-today", kind: "access", expires_at: iso(NOW - HOUR) }, { token_hash: "r-old", kind: "refresh", expires_at: iso(NOW - 1000) }, { token_hash: "r-used", kind: "refresh", rotated_at: iso(NOW - 50 * DAY), expires_at: iso(NOW + DAY) });
  const report = plain(await loadService("src/lib/services/apiCleanup.ts", s.db, { env: ON }).runApiCleanup());
  assert.deepEqual([report.errors, report.sign_in_rows_pruned], [[], 8]);
  assert.deepEqual(s.rows("oauth_connections").map((c) => c.id).sort(), [live.id, local.id, id(803)].sort());
  const hashes = s.rows("oauth_tokens").map((t) => t.token_hash);
  assert.ok(hashes.includes("a-today") && hashes.includes("r-used") && hashes.includes(sha256(live.refresh)) && !hashes.includes("a-old") && !hashes.includes("r-old"));
  const clients = s.rows("oauth_clients").map((c) => c.client_id);
  assert.ok(!clients.includes(app) && clients.includes(used));
  assert.equal(await status(s, live.access), 200);
});

// ── "Let me approve in the chat": the setting and the server's check ─────────

test("approving in the chat: off, only for Claude and ChatGPT, only by the person, and the check reads it fresh", async () => {
  const s = signIn();
  const claude = await s.connect({ accounts });
  const local = await s.connect({ accounts, app: { client_id: CLAUDE_CODE, redirect_uri: "http://localhost:3118/callback" } });
  const allowed = (actor) => loadService("src/lib/oauth/chatApproval.ts", s.db, { env: ON }).chatApprovalAllowed(actor);
  const actor = (c, over = {}) => ({ kind: "oauth", connectionId: c.id, userId: U.me, teamId: T.team, mode: "prepare", ...over });
  const on = (c, value = true, opts = {}) => s.page(ONE, "PATCH", { params: { id: c.id }, body: { allow_chat_approval: value }, ...opts });
  assert.equal(await allowed(actor(claude)), false, "off to begin with");
  assert.deepEqual([(await on(local)).status, (await on(local)).body.error.code], [409, "chat_approval_not_possible"]);
  assert.equal((await on(claude, true, { session: SESSION.mate })).status, 404);
  assert.equal((await on(claude)).body.data.allow_chat_approval, true);
  assert.equal(await allowed(actor(claude)), true);
  s.connection(local.id).allow_chat_approval = true; // even if the row said so
  assert.equal(await allowed(actor(local)), false);
  for (const over of [{ kind: "api_key", keyId: KEY.mine }, { connectionId: undefined }, { mode: "read" }, { userId: U.mate }, { teamId: T.otherTeam }, { connectionId: id(999) }]) assert.equal(await allowed(actor(claude, over)), false, JSON.stringify(over));
  s.connection(claude.id).mode = "read";
  assert.equal(await allowed(actor(claude)), false);
  s.connection(claude.id).mode = "prepare";
  await on(claude, false);
  assert.equal(await allowed(actor(claude)), false);
  await on(claude);
  s.connection(claude.id).revoked_at = iso(NOW);
  assert.equal(await allowed(actor(claude)), false);
  assert.equal(await loadService("src/lib/oauth/chatApproval.ts", s.db, { env: ENV }).chatApprovalAllowed(actor(claude)), false);
});

// ── Switched off, and before the script is run ───────────────────────────────

const NEW_ROUTES = { "api/oauth/resource-metadata": "GET", "api/oauth/server-metadata": "GET", "oauth/authorize": "GET", "api/oauth/token": "POST", "api/oauth/revoke": "POST", "api/oauth/register": "POST", "api/oauth/consent": "GET POST", "api/oauth/connections": "GET", "api/oauth/connections/[id]": "PATCH DELETE", "api/oauth/connections/disconnect-all": "POST" };

test("switched off: no new address answers, the 401 is as it was, an app's token is just another wrong token, and the database is not asked", async () => {
  const s = signIn({ env: { ...ENV } });
  for (const [path, methods] of Object.entries(NEW_ROUTES)) for (const method of methods.split(" ")) {
    const res = await s.load(`src/app/${path}/route.ts`)[method](new Request(`${SITE}/${path}`, { method, headers: { authorization: `Bearer ${SESSION.me}`, origin: SITE, "content-type": "application/json" }, ...(["POST", "PATCH"].includes(method) ? { body: "{}" } : {}) }), { params: { id: id(1) } });
    assert.equal(res.status, 404, `${method} ${path}`);
  }
  assert.equal((await modern(s.mcp, "tools/list", {}, { key: null })).headers.get("www-authenticate"), 'Bearer realm="Clip Dash"');
  const r = await modern(s.mcp, "tools/list", {}, { key: `cd_oat_${"x".repeat(43)}` });
  assert.deepEqual([r.status, r.headers.get("www-authenticate"), r.body.error.data.reason], [401, 'Bearer realm="Clip Dash", error="invalid_token"', "invalid"]);
  assert.equal(s.db.calls.length, 0);
  const withKey = signIn({ env: { ...ENV }, seed: { api_keys: [keyRow()] } });
  const list = await modern(withKey.mcp, "tools/list", {}, { key: RAW_KEY });
  assert.ok(list.body.result.tools.every((t) => !t._meta?.securitySchemes), "no tool speaks of signing in");
});

/** A database the script has not reached: its tables and columns are refused by name. */
function oldDb() {
  const s = signIn({ env: { ...ENV }, seed: { api_keys: [keyRow({ mode: "auto" })] } });
  const refused = [];
  const none = (table) => new Proxy({}, { get: (_, p) => (p === "then" ? (done) => done({ data: null, count: null, error: { code: "PGRST205", message: `no ${table}` } }) : () => none(table)) });
  const from = s.db.client.from, rpc = s.db.client.rpc;
  const strict = (table, q) => new Proxy(q, { get: (t, p) => (...a) => {
    const text = JSON.stringify(a);
    if (/created_by_connection_id|[^_]connection_id/.test(text)) refused.push(`${table}.connection_id`);
    const next = t[p](...a);
    return p === "then" ? next : strict(table, next);
  } });
  s.db.client.from = (table) => { if (table.startsWith("oauth_")) { refused.push(table); return none(table); } return strict(table, from(table)); };
  s.db.client.rpc = (name, p) => { if (name.startsWith("oauth_")) refused.push(name); return rpc(name, p); };
  return { s, refused };
}

test("before the script is run everything that exists keeps working, and nothing on those paths needs the new tables", async () => {
  const { s, refused } = oldDb();
  assert.equal((await toolCall(s.mcp, "create_post", create(), { key: RAW_KEY })).structuredContent.group.status, "scheduled");
  assert.equal((await s.page("src/app/api/api-keys/activity/route.ts", "GET")).status, 200);
  const pending = await toolCall(s.mcp, "create_post", create({ targets: [{ account_id: A.ig }], idempotency_key: "key-0002-abcdef" }), { key: RAW_KEY });
  const groupId = pending.structuredContent.group.group_id;
  assert.equal((await s.page("src/app/api/approvals/[groupId]/route.ts", "GET", { params: { groupId } })).body.data.created_by.key_name, "Test bot");
  // The text edit that hands an automatic post to its editor, the box, its status, and the page that stops posts.
  const scheduled = await toolCall(s.mcp, "create_post", create({ allow_duplicate: true, schedule: { type: "at", at: iso(NOW + 3 * HOUR) }, idempotency_key: "key-0003-abcdef" }), { key: RAW_KEY });
  const edited = await toolCall(s.mcp, "update_post", { post_id: scheduled.structuredContent.group.posts[0].id, caption: "Edited" }, { key: RAW_KEY });
  assert.notEqual(edited.isError, true, edited.content?.[0]?.text);
  const box_id = (await toolCall(s.mcp, "open_post_box", {}, { key: RAW_KEY })).structuredContent.box_id;
  assert.equal((await toolCall(s.mcp, "box_load", { box_id }, { key: RAW_KEY })).structuredContent.boards_in_box, false);
  assert.equal((await toolCall(s.mcp, "box_submit", { box_id, upload_id: UP.ready, caption: "Box", targets: [{ account_id: A.x1 }], schedule: { type: "now" } }, { key: RAW_KEY })).structuredContent.box.state, "submitted");
  assert.equal((await toolCall(s.mcp, "box_approve", { box_id, ticket: "x", content_version: "0".repeat(32) }, { key: RAW_KEY })).structuredContent.reason, "not_allowed");
  assert.equal((await s.page("src/app/api/approvals/[groupId]/stop/route.ts", "GET", { params: { groupId: box_id } })).status, 200);
  assert.equal((await s.page("src/app/api/api-keys/[id]/route.ts", "DELETE", { params: { id: KEY.mine } })).status, 200);
  assert.deepEqual(refused, [], "none of these names a new table or column");
  // These look for connections to end, and carry on without the tables.
  const removed = await s.load("src/app/api/team/invite/route.ts").DELETE(new Request(`${SITE}/api/team/invite?userId=${U.mate}`, { method: "DELETE", headers: { authorization: `Bearer ${SESSION.me}` } }));
  assert.equal(removed.status, 200);
  const report = plain(await loadService("src/lib/services/apiCleanup.ts", s.db, { env: ENV }).runApiCleanup());
  assert.deepEqual([report.errors, report.sign_in_rows_pruned], [[], 0]);
  assert.deepEqual([...new Set(refused)].sort(), ["oauth_connections", "oauth_requests"]);
});

// ── Coming back after the login ──────────────────────────────────────────────

test("the login keeps the way back to the permission page, and only while the page exists", async () => {
  const links = await import("../src/lib/authLinks.ts");
  const flow = loadModule("src/lib/signInFlow.ts", { "./authLinks": links }).exports;
  const visit = (href, session, env) => loadModule("src/middleware.ts", {
    "@supabase/ssr": { createServerClient: () => ({ auth: { getSession: async () => ({ data: { session } }) } }) }, "next/server": nextServer, "@/lib/authLinks": links, "@/lib/signInFlow": flow,
  }, { env }).exports.middleware({ nextUrl: new URL(href), url: href, cookies: { getAll: () => [] } });
  const page = `/oauth/consent?r=${"r".repeat(43)}`;
  const on = { OAUTH_SIGN_IN: "on" };
  const login = new URL((await visit(SITE + page, null, on)).redirectedTo);
  assert.deepEqual([login.pathname, login.searchParams.get("redirect")], ["/login", page]);
  assert.equal((await visit(login.href, { user: {} }, on)).redirectedTo, SITE + page, "password login, and a second tab that is signed in already");
  assert.equal((await visit(SITE + page, { user: {} }, on)).passedThrough, true);
  assert.equal((await visit(SITE + page, null, {})).passedThrough, true, "switched off: straight to the 404, no login first");
  for (const open of ["/oauth/error?reason=busy", "/oauth/authorize?client_id=x", "/.well-known/oauth-authorization-server"]) assert.equal((await visit(SITE + open, null, on)).passedThrough, true, open);

  const next = links.safeRedirectPath(new URL(flow.authCallbackUrl(SITE, page)).searchParams.get("next"));
  assert.equal(next, page);
  for (const isNew of [false, true]) for (const pendingInvites of [0, 2]) assert.equal(flow.afterSignInDestination({ next, isNew, pendingInvites }), page, "also a brand-new Google account");
  assert.equal(flow.afterSignInDestination({ next: "/uploads", isNew: true, pendingInvites: 0 }), "/onboarding", "other pages as before");
  // Nothing after the path can turn it into another site.
  const tricky = `${page}&next=//evil.example`;
  assert.equal(new URL(flow.afterSignInDestination({ next: links.safeRedirectPath(tricky), isNew: true, pendingInvites: 0 }), SITE).origin, SITE);
  for (const bad of ["https://evil.example/oauth/consent?r=x", "//evil.example/oauth/consent?r=x", "/\\evil.example/oauth/consent?r=x"]) assert.equal(links.safeRedirectPath(bad), null, bad);
});

test("a cancelled or refused Google login says so and keeps the way back", async () => {
  const links = await import("../src/lib/authLinks.ts");
  const flow = loadModule("src/lib/signInFlow.ts", { "./authLinks": links }).exports;
  assert.equal(flow.signInProblem("?next=/x", ""), null);
  assert.match(flow.signInProblem("?error=access_denied&error_description=The+user+denied", ""), /cancelled/);
  assert.match(flow.signInProblem("", "#error=access_denied&error_code=otp_expired&error_description=%3Cscript%3E"), /expired/);
  assert.match(flow.signInProblem("?error=server_error", ""), /didn't work/);
  assert.equal(flow.loginUrl(null), "/login");
  assert.equal(flow.loginRedirectFromParams(new URL(SITE + flow.loginUrl("/oauth/consent?r=abc")).searchParams), "/oauth/consent?r=abc");
});
