// Run: node --test scripts/test-ai-sign-in-consent.mjs
// "Sign in with Clip Dash", the browser's half: an app sends someone to /oauth/authorize, and they
// answer on the permission page. The real route handlers run on an in-memory database.
import test from "node:test";
import assert from "node:assert/strict";
import { A, HOUR, plain } from "./apiFixtures.mjs";
import { CHATGPT, CLAUDE, CLAUDE_BACK, CLAUDE_CODE, CONSENT, DOCUMENTS, NOW, ON, RESOURCE, SESSION, SITE, T, U, iso, sha256, signIn } from "./signInFixtures.mjs";

const back = (res) => Object.fromEntries(new URL(res.body.data.redirect_to).searchParams);
const reason = (o) => (o.location.pathname === "/oauth/error" ? o.location.searchParams.get("reason") : `sent to ${o.location.href}`);

test("a good request is saved and the browser goes to our page with a random id, a cookie, and nothing else", async () => {
  const s = signIn();
  const o = await s.open();
  assert.equal(o.status, 303);
  assert.equal(o.location.origin + o.location.pathname, `${SITE}/oauth/consent`);
  assert.deepEqual([...o.location.searchParams.keys()], ["r"]);
  assert.match(o.r, /^[A-Za-z0-9_-]{43}$/);
  assert.match(o.cookie, new RegExp(`^__Host-cd_oauth_${o.r.slice(0, 8)}=[A-Za-z0-9_-]{43}; Path=/; Max-Age=1200; HttpOnly; SameSite=Lax; Secure$`));
  assert.equal(o.headers.get("cache-control"), "no-store");
  const row = s.rows("oauth_requests")[0];
  assert.deepEqual([row.request_hash, row.redirect_uri, row.state, row.resource, row.scope], [sha256(o.r), CLAUDE_BACK, "st-1", RESOURCE, "clipdash"]);
  assert.ok(!JSON.stringify(s.db.tables).includes(o.r), "the id itself is stored nowhere");
});

test("resource must be there, as every known app sends it; only Grok, which nobody has confirmed, may leave it out", async () => {
  const s = signIn();
  const local = (await s.register(["http://localhost:1/callback"])).body.client_id;
  const grokSelf = (await s.register(["https://grok.com/connectors-oauth-exchange-code/"])).body.client_id;
  const grok = "https://grok.com/connectors-oauth-exchange-code/";
  for (const resource of [undefined, ""]) {
    for (const app of [{}, { client_id: CLAUDE_CODE, redirect_uri: "http://localhost:5/callback" }, { client_id: CHATGPT, redirect_uri: "https://chatgpt.com/connector_platform_oauth_redirect" }, { client_id: local, redirect_uri: "http://localhost:5/callback" },
      { client_id: "https://cursor.com/oauth/mcp-client.json", redirect_uri: grok }, { client_id: "https://vscode.dev/oauth/client-metadata.json", redirect_uri: "https://vscode.dev/redirect" }, { client_id: "https://chatgpt.com/oauth/codex/client.json", redirect_uri: "http://127.0.0.1:5/callback" }]) {
      const o = await s.open({ ...app, resource });
      assert.deepEqual([o.location.searchParams.get("error"), o.location.searchParams.get("state")], ["invalid_target", "st-1"], `${app.client_id} ${resource}`);
    }
    for (const client_id of [grokSelf, "https://grok.com/oauth/mcp-client.json"]) {
      assert.equal((await s.open({ client_id, redirect_uri: grok, resource })).location.pathname, "/oauth/consent");
      assert.equal(s.rows("oauth_requests").at(-1).resource, RESOURCE);
    }
  }
  assert.equal((await s.open({ client_id: grokSelf, redirect_uri: grok, resource: "https://other.example/api/mcp" })).location.searchParams.get("error"), "invalid_target", "a wrong one is refused for Grok too");
});

test("other scopes and prompt=none change nothing: a person always decides", async () => {
  const s = signIn();
  const o = await s.open({ scope: "openid offline_access admin", prompt: "none" });
  assert.equal(o.location.pathname, "/oauth/consent");
  assert.deepEqual([s.rows("oauth_requests")[0].resource, s.rows("oauth_requests")[0].scope], [RESOURCE, "clipdash"]);
});

test("a wrong app or a wrong return address is shown on our page and never sends anyone anywhere", async () => {
  const cases = [
    [{ client_id: undefined }, "unknown_app"], [{ client_id: "" }, "unknown_app"], [{ client_id: "claude" }, "unknown_app"], [{ client_id: `cd_client_${"x".repeat(22)}` }, "unknown_app"],
    [{ client_id: "https://evil.example/client.json" }, "unsupported_app"], [{ client_id: `${CLAUDE}/` }, "unsupported_app"], [{ client_id: "https://169.254.169.254/latest/meta-data" }, "unknown_app"], [{ client_id: "http://claude.ai/oauth/mcp-oauth-client-metadata" }, "unknown_app"],
    [{ redirect_uri: undefined }, "bad_address"], [{ redirect_uri: "https://evil.example/cb" }, "bad_address"], [{ redirect_uri: `${CLAUDE_BACK}/` }, "bad_address"], [{ redirect_uri: `${CLAUDE_BACK}?x=1` }, "bad_address"],
    [{ redirect_uri: "javascript:alert(1)" }, "bad_address"], [{ redirect_uri: "http://localhost/callback" }, "bad_address"], [{ redirect_uri: "https://claude.ai@evil.example/api/mcp/auth_callback" }, "bad_address"],
    [{ client_id: CLAUDE_CODE, redirect_uri: "http://localhost.evil.example/callback" }, "bad_address"], [{ client_id: CLAUDE_CODE, redirect_uri: "http://localhost:5/other" }, "bad_address"],
    [{ client_id: CLAUDE_CODE }, "bad_address"], // another app's address
  ];
  for (const [over, expected] of cases) {
    const s = signIn();
    const o = await s.open(over);
    assert.equal(reason(o), expected, JSON.stringify(over));
    assert.equal(o.location.origin, SITE);
    assert.equal(s.rows("oauth_requests").length, 0);
    assert.ok(s.fetched.every((u) => u in DOCUMENTS), "no stranger's address is fetched");
  }
});

test("a field sent twice is refused, because two readers could disagree on which one counts", async () => {
  const s = signIn();
  for (const extra of ["&redirect_uri=https%3A%2F%2Fevil.example%2Fcb", "&client_id=x", "&state=2", "&code_challenge_method=plain"]) {
    assert.equal(reason(await s.open({}, { url: s.authorizeUrl() + extra })), "bad_request", extra);
  }
});

test("after that, the app hears about its own mistakes, with its state and our iss", async () => {
  const cases = [
    [{ response_type: "token" }, "unsupported_response_type"], [{ response_type: undefined }, "unsupported_response_type"],
    [{ code_challenge_method: "plain" }, "invalid_request"], [{ code_challenge_method: undefined }, "invalid_request"], [{ code_challenge: undefined }, "invalid_request"], [{ code_challenge: "short" }, "invalid_request"], [{ code_challenge: `${"c".repeat(42)}=` }, "invalid_request"],
    [{ resource: "https://other.example/api/mcp" }, "invalid_target"], [{ resource: `${SITE}/api/v1` }, "invalid_target"],
  ];
  for (const [over, error] of cases) {
    const s = signIn();
    const o = await s.open(over);
    assert.equal(o.location.origin + o.location.pathname, CLAUDE_BACK, JSON.stringify(over));
    assert.deepEqual([o.location.searchParams.get("error"), o.location.searchParams.get("state"), o.location.searchParams.get("iss"), o.location.searchParams.get("code")], [error, "st-1", SITE, null]);
    assert.equal(s.rows("oauth_requests").length, 0);
  }
  const long = await signIn().open({ state: "s".repeat(4001) });
  assert.deepEqual([long.location.searchParams.get("error"), long.location.searchParams.get("state")], ["invalid_request", null]);
});

test("an app's document: checked, kept for a while, and an old good copy helps when the app's site is down", async () => {
  const documents = { ...DOCUMENTS };
  const s = signIn({ documents });
  await s.open();
  await s.open();
  assert.deepEqual(s.fetched, [CLAUDE], "the second time comes from our copy");
  documents[CLAUDE] = () => { throw new Error("timeout"); };
  s.age("oauth_clients", "cache_until", HOUR);
  assert.equal((await s.open()).location.pathname, "/oauth/consent", "our copy is an hour old");
  s.age("oauth_clients", "fetched_at", 8 * 24 * HOUR);
  assert.equal(reason(await s.open()), "app_unreachable", "our copy is a week old");
  assert.equal(reason(await s.open()), "app_unreachable");
  assert.equal(s.fetched.length, 4, "a failure is not remembered");
  documents[CLAUDE] = DOCUMENTS[CLAUDE];
  assert.equal((await s.open()).location.pathname, "/oauth/consent");
});

test("a document we can't accept stops the sign-in, even with an older good copy", async () => {
  const good = DOCUMENTS[CLAUDE];
  for (const [what, bad] of Object.entries({
    "another client_id": { ...good, client_id: CHATGPT }, "no client_id": { ...good, client_id: undefined }, "a secret": { ...good, client_secret: "x" }, "wants a secret": { ...good, token_endpoint_auth_method: "client_secret_basic" },
    "no addresses": { ...good, redirect_uris: [] }, "only a stranger's address": { ...good, redirect_uris: ["https://evil.example/cb"] }, "too many addresses": { ...good, redirect_uris: Array(21).fill(CLAUDE_BACK) },
    "not a list": { ...good, redirect_uris: CLAUDE_BACK }, "no code flow": { ...good, response_types: ["token"] }, "not an object": "x", "null": null,
  })) {
    const documents = { ...DOCUMENTS };
    const s = signIn({ documents });
    await s.open();
    documents[CLAUDE] = () => ({ json: bad, cacheControl: null });
    s.age("oauth_clients", "cache_until", HOUR);
    assert.equal(reason(await s.open()), "app_unreachable", what);
  }
});

test("a blocked app is stopped at once, also one whose page is already open, and unblocking is by hand", async () => {
  const s = signIn();
  const open = await s.open();
  s.rows("oauth_clients")[0].blocked_at = iso(NOW);
  assert.equal(reason(await s.open()), "blocked_app");
  assert.equal((await s.view(open.r)).body.error.code, "request_gone");
  assert.equal((await s.answer(open.r, { account_ids: [A.bsky] })).body.error.code, "request_gone");
  s.age("oauth_clients", "cache_until", HOUR);
  assert.equal(reason(await s.open()), "blocked_app", "a new copy of the document does not unblock it");
});

test("opening too many sign-ins from one address is stopped; without the limiter nothing opens", async () => {
  const s = signIn();
  for (let i = 0; i < 60; i++) assert.equal((await s.open()).location.pathname, "/oauth/consent");
  assert.equal(reason(await s.open()), "busy");
  assert.equal((await s.open({}, { headers: { "x-forwarded-for": "198.51.100.7" } })).location.pathname, "/oauth/consent", "another address is not affected");
  const down = signIn();
  const rpc = down.db.client.rpc;
  down.db.client.rpc = async (name, p) => (name === "api_rate_hit" ? { data: null, error: { code: "XX000" } } : rpc(name, p));
  assert.equal(reason(await down.open()), "busy");
});

// ── The permission page ──────────────────────────────────────────────────────

test("the page shows our name for the app, where it returns, who is signed in, and only that person's own accounts", async () => {
  const s = signIn();
  const { r } = await s.open();
  const v = await s.view(r);
  assert.equal(v.status, 200);
  assert.equal(v.headers.get("cache-control"), "no-store");
  const d = v.body.data;
  assert.deepEqual([d.app, d.return_to, d.user.email, d.workspace.name, d.unavailable], [{ id: "claude", name: "Claude" }, { host: "claude.ai", loopback: false }, "me@example.test", "Studio", null]);
  const ids = d.accounts.map((a) => a.id);
  assert.ok(ids.includes(A.bsky) && !ids.includes(A.mateBsky) && !ids.includes(A.foreignBsky));
  assert.equal(d.accounts.find((a) => a.platform === "linkedin").available, false, "a platform that is off says so");
  assert.doesNotMatch(JSON.stringify(v.body), /SECRET|token|challenge|st-1|whatever it says/i);
});

test("an app on the person's own computer is marked as one", async () => {
  const s = signIn();
  const { r } = await s.open({ client_id: CLAUDE_CODE, redirect_uri: "http://127.0.0.1:51234/callback" });
  const d = (await s.view(r)).body.data;
  assert.deepEqual([d.app.name, d.return_to], ["Claude Code", { host: "127.0.0.1", loopback: true }]);
});

test("without a website login there is nothing to see or press: no session, an API key, an app's token, an OAuth login of Supabase", async () => {
  const s = signIn();
  const c = await s.connect({ accounts: [A.bsky] });
  const { r } = await s.open();
  const supabaseOauth = `eyJhbGciOiJIUzI1NiJ9.${Buffer.from('{"client_id":"x"}').toString("base64url")}.s`;
  for (const session of [null, "nonsense", `cd_live_${"K".repeat(43)}`, c.access, c.refresh, supabaseOauth]) {
    assert.equal((await s.view(r, { session })).status, 401, String(session).slice(0, 8));
    assert.equal((await s.answer(r, { account_ids: [A.bsky] }, { session })).status, 401);
  }
  assert.equal(s.rows("oauth_connections").length, 1);
});

test("another person's request id, or one from another browser, is worth nothing", async () => {
  const s = signIn();
  const { r } = await s.open();
  const elsewhere = new Map();
  for (const [name, jar] of [["no cookie", elsewhere], ["another request's cookie", new Map([["x", [...s.jar.values()][0].replace(r.slice(0, 8), "AAAAAAAA")]])], ["a guessed cookie", new Map([["x", `__Host-cd_oauth_${r.slice(0, 8)}=${"A".repeat(43)}`]])]]) {
    assert.deepEqual([(await s.view(r, { jar, session: SESSION.mate })).body.error.code, (await s.answer(r, { account_ids: [A.mateBsky] }, { jar, session: SESSION.mate })).body.error.code], ["request_gone", "request_gone"], name);
  }
  for (const id of ["", "x", "A".repeat(43), `${r}x`, "../../x", undefined]) assert.equal((await s.view(id)).body.error.code, "request_gone", String(id));
  assert.equal((await s.answer(r, { account_ids: [A.bsky] })).status, 200, "the browser that opened it can still answer");
});

test("Allow: one connection with exactly the choices made, a code for the app, the consent on record, an email", async () => {
  const s = signIn();
  const { r } = await s.open();
  const res = await s.answer(r, { account_ids: [A.bsky, A.ig, A.bsky] });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  const url = new URL(res.body.data.redirect_to);
  assert.equal(url.origin + url.pathname, CLAUDE_BACK);
  assert.deepEqual(Object.keys(back(res)).sort(), ["code", "iss", "state"]);
  assert.deepEqual([back(res).state, back(res).iss], ["st-1", SITE]);
  assert.match(back(res).code, /^cd_oac_[A-Za-z0-9_-]{43}$/);
  const c = plain(s.rows("oauth_connections")[0]);
  assert.deepEqual([c.user_id, c.team_id, c.client_id, c.client_name, c.redirect_host, c.mode, c.allowed_account_ids, c.allow_chat_approval, c.consent_version, c.activated_at],
    [U.me, T.team, CLAUDE, "Claude", "claude.ai", "prepare", [A.bsky, A.ig], false, CONSENT, null]);
  assert.ok(c.consented_at);
  const log = s.rows("api_audit_log");
  assert.deepEqual(log.map((x) => [x.action, x.actor_kind, x.user_id, x.client_id, x.connection_id, x.detail]), [
    ["ai_consent", "web", U.me, CLAUDE, c.id, `text version ${CONSENT}, Claude`], ["connection_created", "web", U.me, CLAUDE, c.id, "Claude: prepare, 2 accounts"]]);
  assert.deepEqual(s.emails.sent.map((e) => [e.name, e.args[0], e.args[1].appName, e.args[1].access, e.args[1].accounts.length]), [["sendAppConnectedEmail", "me@example.test", "Claude", "prepare", 2]]);
});

test("the code, the state and the return address are in no log and no activity row", async () => {
  const s = signIn();
  const c = await s.connect({ accounts: [A.bsky] });
  await s.swap(c.code);
  await s.refresh(`cd_ort_${"x".repeat(43)}`);
  const written = JSON.stringify([s.logs, s.rows("api_audit_log"), s.db.tables]);
  for (const secret of [c.code, c.access, c.refresh]) assert.ok(!written.includes(secret));
  for (const secret of ["st-1", "auth_callback", sha256(c.access)]) assert.ok(!JSON.stringify([s.logs, s.rows("api_audit_log")]).includes(secret), secret);
});

test("answered once: a second Allow, a Cancel after Allow, and an old page get nothing", async () => {
  const s = signIn();
  const one = await s.open();
  const both = await Promise.all([s.answer(one.r, { account_ids: [A.bsky] }), s.answer(one.r, { account_ids: [A.bsky] })]);
  assert.deepEqual(both.map((x) => x.status).sort(), [200, 410]);
  assert.equal((await s.answer(one.r, { decision: "cancel" })).body.error.code, "request_gone");
  assert.equal((await s.view(one.r)).body.error.code, "request_gone");
  const two = await s.open();
  s.age("oauth_requests", "expires_at", 21 * 60_000);
  assert.equal((await s.answer(two.r, { account_ids: [A.bsky] })).body.error.code, "request_gone");
  assert.equal(s.rows("oauth_connections").length, 1);
});

test("Cancel tells the app no, with its state and our iss, and connects nothing", async () => {
  const s = signIn();
  const { r } = await s.open();
  const res = await s.answer(r, { decision: "cancel", account_ids: undefined, consent: undefined });
  assert.deepEqual([back(res).error, back(res).state, back(res).iss, back(res).code], ["access_denied", "st-1", SITE, undefined]);
  assert.equal(s.rows("oauth_connections").length, 0);
  assert.equal((await s.answer(r, { account_ids: [A.bsky] })).body.error.code, "request_gone");
});

test("the choices are checked on the server, whatever the page sent", async () => {
  const s = signIn();
  const { r } = await s.open();
  const cases = [
    [{ account_ids: [] }, "no_accounts"], [{ account_ids: undefined }, "no_accounts"], [{ account_ids: null }, "no_accounts"], [{ account_ids: "all" }, "no_accounts"],
    [{ account_ids: [A.bsky, A.mateBsky] }, "account_not_yours"], [{ account_ids: [A.foreignBsky] }, "account_not_yours"], [{ account_ids: ["x"] }, "account_not_yours"], [{ account_ids: [{ id: A.bsky }] }, "account_not_yours"],
    [{ account_ids: [A.bsky], mode: "admin" }, "bad_mode"], [{ account_ids: [A.bsky], mode: undefined }, "bad_mode"],
    [{ account_ids: [A.bsky], consent: undefined }, "consent_missing"], [{ account_ids: [A.bsky], consent: true }, "consent_missing"], [{ account_ids: [A.bsky], consent: "an older text" }, "consent_missing"],
    [{ account_ids: [A.bsky], mode: "auto" }, "auto_consent_missing"], [{ account_ids: [A.bsky], mode: "auto", auto_consent: "yes" }, "auto_consent_missing"],
    [{ account_ids: [A.bsky], decision: "maybe" }, "bad_request"],
  ];
  for (const [body, code] of cases) {
    const res = await s.answer(r, body);
    assert.equal(res.body.error.code, code, JSON.stringify(body));
    assert.ok(res.status >= 400);
  }
  assert.equal(s.rows("oauth_connections").length, 0);
  // Values it does not take from the page change nothing.
  const res = await s.answer(r, { account_ids: [A.bsky], mode: "auto", auto_consent: true, redirect_uri: "https://evil.example/", client_id: CHATGPT, user_id: U.mate, team_id: T.otherTeam, allow_chat_approval: true });
  assert.equal(new URL(res.body.data.redirect_to).host, "claude.ai");
  const c = s.rows("oauth_connections")[0];
  assert.deepEqual([c.user_id, c.team_id, c.client_id, c.mode, c.allow_chat_approval], [U.me, T.team, CLAUDE, "auto", false]);
});

test("another site cannot press Allow: wrong or missing Origin, a form post, cookies without the session", async () => {
  const s = signIn();
  const { r } = await s.open();
  for (const origin of ["https://evil.example", "null", null, "http://clipdash.test", "https://clipdash.test.evil.example"]) {
    const res = await s.answer(r, { account_ids: [A.bsky] }, { origin });
    assert.deepEqual([res.status, res.body.error.code], [403, "wrong_origin"], String(origin));
  }
  for (const type of ["text/plain", "application/x-www-form-urlencoded", "multipart/form-data"]) assert.equal((await s.answer(r, { account_ids: [A.bsky] }, { type })).body.error.code, "bad_request", type);
  assert.equal((await s.answer(r, { account_ids: [A.bsky] }, { session: null })).status, 401);
  assert.equal(s.rows("oauth_connections").length, 0);
});

test("a workspace that is not on the list, is paused, or has no accounts: the page says why, Allow is refused, Cancel works", async () => {
  const cases = {
    not_enabled: () => signIn({ env: { ...ON, API_ACCESS_TEAM_IDS: T.otherTeam } }),
    paused: () => { const s = signIn(); s.rows("teams").find((t) => t.id === T.team).plan_status = "canceled"; return s; },
    no_accounts: () => { const s = signIn(); s.db.tables.platform_accounts = s.rows("platform_accounts").filter((a) => a.user_id !== U.me); return s; },
  };
  for (const [reasonName, make] of Object.entries(cases)) {
    const s = make();
    const { r, location } = await s.open();
    assert.equal(location.pathname, "/oauth/consent", "no loop: the page opens and explains");
    assert.equal((await s.view(r)).body.data.unavailable, reasonName);
    const res = await s.answer(r, { account_ids: [A.bsky] });
    assert.deepEqual([res.status, res.body.error.code], [403, reasonName]);
    assert.equal(s.rows("oauth_connections").length, 0);
    assert.equal(back(await s.answer(r, { decision: "cancel" })).error, "access_denied");
  }
});

test("at most ten connected apps, and at most thirty Allow presses an hour", async () => {
  const s = signIn({ seed: { oauth_connections: Array.from({ length: 10 }, (_, i) => ({ id: `c${i}`, team_id: T.team, user_id: U.me, client_id: `app${i}`, activated_at: iso(NOW), revoked_at: null, expires_at: iso(NOW + HOUR), allowed_account_ids: [A.bsky] })) } });
  const { r } = await s.open();
  const res = await s.answer(r, { account_ids: [A.bsky] });
  assert.deepEqual([res.status, res.body.error.code], [409, "too_many_connections"]);
  s.rows("oauth_connections")[0].revoked_at = iso(NOW);
  assert.equal((await s.answer(r, { account_ids: [A.bsky] })).status, 200, "the same page works after disconnecting one");
  let last;
  for (let i = 0; i < 31; i++) last = await s.answer((await s.open({}, { headers: { "x-forwarded-for": `198.51.100.${i}` } })).r, { account_ids: [] });
  assert.deepEqual([last.status, last.body.error.code], [429, "busy"]);
});
