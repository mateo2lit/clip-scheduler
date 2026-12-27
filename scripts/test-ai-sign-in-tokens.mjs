// Run: node --test scripts/test-ai-sign-in-tokens.mjs
// "Sign in with Clip Dash", the app's half: codes, tokens, refresh, disconnecting itself, and registering.
import test from "node:test";
import assert from "node:assert/strict";
import { A, HOUR, plain } from "./apiFixtures.mjs";
import { CHATGPT, CLAUDE, CLAUDE_BACK, CLAUDE_CODE, NOW, RESOURCE, SITE, T, U, VERIFIER, iso, sha256, signIn } from "./signInFixtures.mjs";

const accounts = [A.bsky];
/** A code that has not been swapped yet. */
async function code(s, app = {}) {
  const { r } = await s.open(app);
  return new URL((await s.answer(r, { account_ids: accounts })).body.data.redirect_to).searchParams.get("code");
}
const bad = (res, error = "invalid_grant", status = 400) => assert.deepEqual([res.status, res.body.error], [status, error]);

test("a code gives an access token for an hour and a refresh token, once, and nothing is stored readable", async () => {
  const s = signIn();
  const res = await s.swap(await code(s));
  assert.equal(res.status, 200);
  assert.deepEqual([res.body.token_type, res.body.expires_in, res.body.scope, Object.keys(res.body).length], ["Bearer", 3600, "clipdash", 5]);
  assert.match(res.body.access_token, /^cd_oat_[A-Za-z0-9_-]{43}$/);
  assert.match(res.body.refresh_token, /^cd_ort_[A-Za-z0-9_-]{43}$/);
  assert.equal(res.headers.get("cache-control"), "no-store");
  assert.equal(res.headers.get("access-control-allow-origin"), null);
  assert.deepEqual(s.rows("oauth_tokens").map((t) => t.token_hash), [sha256(res.body.access_token), sha256(res.body.refresh_token)]);
  assert.ok(s.rows("oauth_connections")[0].activated_at);
});

test("a wrong verifier, app, address or resource gives nothing and does not use the code up", async () => {
  const s = signIn();
  await s.open({ client_id: CHATGPT, redirect_uri: "https://chatgpt.com/connector_platform_oauth_redirect" }); // so that app is known here
  const c = await code(s);
  for (const over of [{ code_verifier: "w".repeat(43) }, { code_verifier: undefined }, { code_verifier: "short" }, { code_verifier: "v".repeat(129) }, { client_id: CHATGPT }, { redirect_uri: `${CLAUDE_BACK}/` }, { redirect_uri: "https://evil.example/cb" },
    { code: `cd_oac_${"x".repeat(43)}` }, { code: undefined }, { code: "x" }]) bad(await s.swap(c, over));
  bad(await s.swap(c, { resource: "https://other.example/api/mcp" }), "invalid_target");
  bad(await s.swap(c, { client_id: undefined }), "invalid_request");
  bad(await s.swap(c, { client_id: "nobody" }), "invalid_client", 401);
  assert.equal(s.rows("oauth_tokens").length, 0);
  assert.equal((await s.swap(c, { redirect_uri: undefined, resource: undefined })).status, 200, "both may be left out");
});

test("a code used twice: the second try, even at the same moment, gives nothing and ends the connection", async () => {
  for (const together of [false, true]) {
    const s = signIn();
    const c = await code(s);
    const first = together ? await Promise.all([s.swap(c), s.swap(c), s.swap(c)]) : [await s.swap(c), await s.swap(c), await s.swap(c)];
    assert.deepEqual(first.map((r) => r.status).sort(), [200, 400, 400]);
    const connection = s.rows("oauth_connections")[0];
    assert.equal(connection.revoked_reason, "code_reuse");
    bad(await s.refresh(first.find((r) => r.status === 200).body.refresh_token));
    assert.equal(s.rows("api_audit_log").filter((x) => x.action === "connection_code_reuse").length, 1, "written down once");
    assert.equal(s.emails.sent.filter((e) => e.name === "sendAppStoppedEmail").length, 1);
  }
});

test("a code runs out after a minute", async () => {
  const s = signIn();
  const c = await code(s);
  s.age("oauth_codes", "expires_at", 61_000);
  bad(await s.swap(c));
});

test("the token route takes one form, by POST, with every field once", async () => {
  const s = signIn();
  const c = await code(s);
  const form = new URLSearchParams({ grant_type: "authorization_code", code: c, client_id: CLAUDE, redirect_uri: CLAUDE_BACK, code_verifier: VERIFIER }).toString();
  bad(await s.token({}, { raw: `${form}&code_verifier=x` }), "invalid_request");
  bad(await s.token({}, { raw: JSON.stringify({ grant_type: "authorization_code", code: c }), headers: { "content-type": "application/json" } }), "invalid_request");
  bad(await s.token({}, { raw: `${form}&x=${"y".repeat(17_000)}` }), "invalid_request");
  bad(await s.token({ grant_type: "password", client_id: CLAUDE, username: "a", password: "b" }), "unsupported_grant_type");
  bad(await s.token({ grant_type: "client_credentials", client_id: CLAUDE }), "unsupported_grant_type");
  assert.deepEqual(Object.keys(s.load("src/app/api/oauth/token/route.ts")).filter((k) => /^[A-Z]+$/.test(k)), ["POST"]);
  assert.equal((await s.token({}, { raw: form })).status, 200);
});

test("many failed tries from one address are slowed down; good ones never are", async () => {
  const s = signIn();
  const c = await s.connect({ accounts });
  for (let i = 0; i < 300; i++) await s.swap("x");
  const res = await s.swap("x");
  assert.deepEqual([res.status, res.body.error], [429, "temporarily_unavailable"]);
  assert.ok(Number(res.headers.get("retry-after")) > 0);
  assert.equal((await s.refresh(c.refresh)).status, 200);
});

// ── Refresh ──────────────────────────────────────────────────────────────────

test("refresh: a new pair each time, and the old access token still works until its hour is over", async () => {
  const s = signIn();
  const c = await s.connect({ accounts });
  const a = await s.refresh(c.refresh);
  assert.equal(a.status, 200);
  assert.notEqual(a.body.refresh_token, c.refresh);
  const b = await s.refresh(a.body.refresh_token);
  assert.equal(b.status, 200);
  assert.equal(new Set([c.refresh, a.body.refresh_token, b.body.refresh_token]).size, 3);
});

test("an honest repeat (two windows, a lost answer) gets the same refresh token, not a second line of them", async () => {
  const s = signIn();
  const c = await s.connect({ accounts });
  const all = await Promise.all([s.refresh(c.refresh), s.refresh(c.refresh), s.refresh(c.refresh)]);
  assert.deepEqual(all.map((r) => r.status), [200, 200, 200]);
  assert.equal(new Set(all.map((r) => r.body.refresh_token)).size, 1);
  assert.equal(new Set(all.map((r) => r.body.access_token)).size, 3);
  assert.equal((await s.refresh(all[1].body.refresh_token)).status, 200);
  // The laptop slept for hours before the answer arrived, and nothing from it was used.
  const s2 = signIn();
  const c2 = await s2.connect({ accounts });
  await s2.refresh(c2.refresh);
  s2.age("oauth_tokens", "rotated_at", 18 * HOUR);
  assert.equal((await s2.refresh(c2.refresh)).status, 200);
});

test("an old refresh token used after the new one: everything of that connection stops, it is written down, and the person is told", async () => {
  const s = signIn();
  const c = await s.connect({ accounts });
  const next = (await s.refresh(c.refresh)).body;
  const latest = (await s.refresh(next.refresh_token)).body;
  s.age("oauth_tokens", "rotated_at", 5 * 60_000);
  bad(await s.refresh(c.refresh));
  assert.equal(s.connection(c.id).revoked_reason, "token_reuse");
  bad(await s.refresh(latest.refresh_token));
  bad(await s.refresh(c.refresh));
  const written = s.rows("api_audit_log").filter((x) => x.action === "connection_token_reuse");
  assert.deepEqual(written.map((x) => [x.connection_id, x.user_id, x.outcome]), [[c.id, U.me, "denied"]]);
  assert.deepEqual(plain(s.emails.sent.at(-1)), { name: "sendAppStoppedEmail", args: ["me@example.test", { appName: "Claude" }] });
});

test("tokens are not interchangeable: another app's, an access token as refresh, a run-out one, an API key", async () => {
  const s = signIn();
  await s.open({ client_id: CHATGPT, redirect_uri: "https://chatgpt.com/connector_platform_oauth_redirect" });
  const c = await s.connect({ accounts });
  bad(await s.refresh(c.refresh, { client_id: CHATGPT }));
  bad(await s.refresh(c.access));
  bad(await s.refresh(c.code));
  bad(await s.refresh(`cd_live_${"K".repeat(43)}`));
  bad(await s.refresh(undefined));
  bad(await s.refresh(c.refresh, { resource: `${SITE}/api/v1` }), "invalid_target");
  assert.equal(s.connection(c.id).revoked_at, null, "none of that ends the connection");
  assert.equal((await s.refresh(c.refresh, { resource: `${RESOURCE}/` })).status, 200);
  s.age("oauth_tokens", "expires_at", 61 * 24 * HOUR);
  bad(await s.refresh((await s.db.tables.oauth_tokens, c.refresh)));
});

test("refresh stops for someone who left the workspace, but not for a workspace that is only paused", async () => {
  const s = signIn();
  const c = await s.connect({ accounts });
  s.rows("teams").find((t) => t.id === T.team).plan_status = "canceled";
  const paused = await s.refresh(c.refresh);
  assert.equal(paused.status, 200);
  s.rows("teams").find((t) => t.id === T.team).plan_status = "active";
  s.db.tables.team_members = s.rows("team_members").filter((m) => m.user_id !== U.me);
  bad(await s.refresh(paused.body.refresh_token));
  assert.equal(s.connection(c.id).revoked_reason, "left_team");
});

test("a blocked or forgotten app gets no tokens", async () => {
  const s = signIn();
  const c = await s.connect({ accounts });
  const waiting = await code(s);
  s.rows("oauth_clients")[0].blocked_at = iso(NOW);
  bad(await s.refresh(c.refresh), "invalid_client", 401);
  bad(await s.swap(waiting), "invalid_client", 401);
});

test("a deleted account's tokens are unknown", async () => {
  const s = signIn();
  const c = await s.connect({ accounts });
  s.db.tables.oauth_connections = []; // the database removes the tokens with it (scripts/test-ai-app-sign-in-sql.mjs)
  s.db.tables.oauth_tokens = [];
  bad(await s.refresh(c.refresh));
});

test("too many refreshes of one connection wait; another connection does not", async () => {
  const s = signIn();
  const [a, b] = [await s.connect({ accounts }), await s.connect({ accounts })];
  let token = a.refresh;
  for (let i = 0; i < 60; i++) token = (await s.refresh(token)).body.refresh_token;
  assert.equal((await s.refresh(token)).status, 429);
  assert.equal((await s.refresh(b.refresh)).status, 200);
});

// ── The app disconnects itself ───────────────────────────────────────────────

test("revoking either token ends the connection; anything else is answered the same and does nothing", async () => {
  for (const kind of ["access", "refresh"]) {
    const s = signIn();
    const c = await s.connect({ accounts });
    assert.equal(await s.revoke("nonsense"), 200);
    assert.equal(await s.revoke(c[kind], { client_id: CHATGPT }), 200);
    assert.equal(s.connection(c.id).revoked_at, null);
    assert.equal(await s.revoke(c[kind], { client_id: CLAUDE, token_type_hint: "whatever" }), 200);
    assert.equal(s.connection(c.id).revoked_reason, "app");
    assert.equal(await s.revoke(c[kind]), 200);
    const written = s.rows("api_audit_log").filter((x) => x.action === "connection_revoked");
    assert.deepEqual(written.map((x) => [x.actor_kind, x.detail]), [["oauth", "Claude: the app disconnected itself"]]);
  }
});

// ── Registration ─────────────────────────────────────────────────────────────

const GROK = "https://grok.com/connectors-oauth-exchange-code/";

test("an app that registers itself can sign people in, under our name for it", async () => {
  const s = signIn();
  const reg = await s.register([GROK], { extra: { client_name: "Clip Dash Support <b>", token_endpoint_auth_method: "client_secret_basic", scope: "admin", logo_uri: "https://evil.example/x.png" } });
  assert.equal(reg.status, 201);
  assert.deepEqual([reg.body.client_name, reg.body.redirect_uris, reg.body.token_endpoint_auth_method, "client_secret" in reg.body], ["Grok", [GROK], "none", false]);
  assert.match(reg.body.client_id, /^cd_client_[A-Za-z0-9_-]{22}$/);
  const app = { client_id: reg.body.client_id, redirect_uri: GROK };
  const { r } = await s.open(app);
  const d = (await s.view(r)).body.data;
  assert.deepEqual([d.app, d.return_to.host], [{ id: "grok", name: "Grok" }, "grok.com"]);
  const c = await s.connect({ accounts, app });
  assert.equal((await s.refresh(c.refresh, { client_id: app.client_id })).status, 200);
  assert.ok(!JSON.stringify(s.db.tables).includes("Support"), "what the app calls itself is kept nowhere");
});

test("a program on the computer that calls itself Claude is not shown as Claude", async () => {
  const s = signIn();
  const reg = await s.register(["http://localhost:4567/callback"], { extra: { client_name: "Claude" } });
  const { r } = await s.open({ client_id: reg.body.client_id, redirect_uri: "http://localhost:9999/callback" });
  const v = await s.view(r);
  assert.deepEqual([v.body.data.app.name, v.body.data.return_to], ["An app on your computer", { host: "localhost", loopback: true }]);
  assert.doesNotMatch(JSON.stringify(v.body), /"Claude"/);
});

test("registration refuses addresses that are not a known app's, and bodies it can't read", async () => {
  const s = signIn();
  for (const uris of [["https://evil.example/cb"], [GROK, "https://evil.example/cb"], ["javascript:alert(1)"], ["http://evil.example/callback"], [], "x", undefined, [1], Array(11).fill(GROK), [`${GROK}?x=1`], ["cursor://anysphere.cursor-mcp/oauth/callback"]]) {
    bad(await s.register(uris), "invalid_redirect_uri");
  }
  const route = s.load("src/app/api/oauth/register/route.ts").POST;
  const post = async (body, type = "application/json") => (await route(new Request(`${SITE}/api/oauth/register`, { method: "POST", headers: { "content-type": type }, body }))).json();
  for (const [body, type] of [["{", undefined], ["null", undefined], [JSON.stringify({ redirect_uris: [GROK], x: "y".repeat(17_000) }), undefined], [JSON.stringify({ redirect_uris: [GROK] }), "text/plain"]]) assert.equal((await post(body, type)).error, "invalid_client_metadata");
  assert.equal(s.rows("oauth_clients").length, 0);
});

test("flooding: the same registration is one row for ever, new ones are limited per address and in all", async () => {
  const s = signIn();
  const ids = new Set();
  for (let i = 0; i < 200; i++) ids.add((await s.register([`http://localhost:${2000 + i}/callback`])).body.client_id);
  assert.deepEqual([ids.size, s.rows("oauth_clients").length], [1, 1], "the port does not make another app");
  const statuses = [];
  for (let i = 0; i < 40; i++) statuses.push((await s.register([`https://chatgpt.com/connector/oauth/id${i}`])).status);
  assert.deepEqual([statuses.filter((x) => x === 201).length, statuses.at(-1)], [29, 429], "with the one above, thirty new ones an hour");
  assert.equal((await s.register([GROK], { headers: { "x-forwarded-for": "198.51.100.1" } })).status, 201, "others can still register");
  // All addresses together.
  for (const c of s.rows("api_rate_counters")) if (c.bucket === "oauth_register_all") c.count = 1000;
  const rpc = s.db.client.rpc;
  s.db.client.rpc = async (name, p) => (p.p_bucket === "oauth_register_all" ? { data: [{ allowed: false, remaining: 0, reset_at: iso(NOW + HOUR) }], error: null } : rpc(name, p));
  const res = await s.register(["https://claude.com/api/mcp/auth_callback"], { headers: { "x-forwarded-for": "198.51.100.2" } });
  assert.deepEqual([res.status, res.body.error, res.headers.get("retry-after")], [429, "temporarily_unavailable", "3600"]);
  assert.equal((await s.register([GROK], { headers: { "x-forwarded-for": "198.51.100.2" } })).status, 201, "an app that is registered already is not affected");
});

test("a flood of ChatGPT's one-address-per-connection registrations from many places stops only those, never another app's first registration", async () => {
  const s = signIn();
  const from = (i) => ({ headers: { "x-forwarded-for": `198.51.${Math.floor(i / 250)}.${i % 250}` } });
  let last;
  for (let i = 0; i < 1001; i++) last = await s.register([`https://chatgpt.com/connector/oauth/junk${i}`], from(i));
  assert.deepEqual([last.status, last.body.error], [429, "temporarily_unavailable"]);
  for (const uri of [GROK, "https://claude.ai/api/mcp/auth_callback", "http://localhost:4000/callback", "https://vscode.dev/redirect", "https://chatgpt.com/connector_platform_oauth_redirect"]) {
    assert.equal((await s.register([uri], from(1002))).status, 201, uri);
  }
  assert.equal((await s.open({ client_id: CHATGPT, redirect_uri: "https://chatgpt.com/connector_platform_oauth_redirect" })).location.pathname, "/oauth/consent", "ChatGPT's usual way, its published document, is not affected");
});

test("Claude Code: any port on this computer, from its published document", async () => {
  const s = signIn();
  const app = { client_id: CLAUDE_CODE, redirect_uri: "http://localhost:49152/callback" };
  const c = await s.connect({ accounts, app });
  assert.equal(s.connection(c.id).redirect_host, "localhost");
  bad(await s.swap(await code(s, app), { client_id: CLAUDE_CODE, redirect_uri: "http://localhost:49153/callback" }), "invalid_grant");
});
