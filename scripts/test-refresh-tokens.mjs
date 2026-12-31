// Run: node --test scripts/test-refresh-tokens.mjs
// The nightly token refresh: renewed tokens are saved or the account is reported as failed, a
// broken job doesn't answer "ok", and its answer carries no account ids (a workflow prints it).
import test from "node:test";
import assert from "node:assert/strict";
import { loadModule, loadTs, nextServer, UPLOAD_COLUMNS } from "./harness.mjs";
import { fakeSupabase } from "./fakeSupabase.mjs";
import { randomBytes } from "node:crypto";
import { protectLogins } from "../src/lib/socialLogins.ts";

const acct = (id, over = {}) => ({ id, provider: "x", team_id: "t", user_id: "u", access_token: "a", refresh_token: `r-${id}`, expiry: null,
  platform_user_id: id, page_id: null, last_reconnect_email_at: null, ...over });

async function nightly(accounts, { refresh = async () => ({ access_token: "new", refresh_token: "r2", expires_in: 7200 }), failSaves = 0, removeError = null, extra = {}, token = "s", breakRead = null, bluesky = {}, login = {}, expose = () => {} } = {}) {
  const d = fakeSupabase({ platform_accounts: accounts, uploads: [], scheduled_posts: [], ai_clip_audio_chunks: [], notification_preferences: [],
    teams: [{ id: "t", owner_id: "u", plan_status: "active" }], ...extra }, { users: { u: { id: "u", email: "owner@example.test" } }, columns: { uploads: UPLOAD_COLUMNS } });
  expose(d.tables);
  let left = failSaves;
  const client = { ...d.client, from: (table) => {
    const q = d.client.from(table);
    if (table !== "platform_accounts") return q;
    if (breakRead === "throw") throw new Error("socket closed token=abc123");
    if (breakRead) return new Proxy({}, { get: (_, p) => (p === "then" ? (ok) => ok({ data: null, error: { message: breakRead } }) : function () { return this; }) });
    return new Proxy(q, { get: (t, p) => p === "update" && left > 0
      ? () => { left--; return { eq: async () => ({ error: { message: "JWT expired" } }) }; } : t[p] });
  } };
  if (removeError) client.storage = { from: () => ({ remove: async () => ({ data: null, error: removeError }) }) };
  const emails = [];
  const alerts = [];
  const email = { sendReconnectEmail: async (...a) => { emails.push(a); return true; } };
  const route = loadModule("src/app/api/worker/refresh-tokens/route.ts", {
    "next/server": nextServer, "@/lib/supabaseAdmin": { supabaseAdmin: protectLogins(client, login) },
    "@/lib/facebook": {}, "@/lib/instagram": {}, "@/lib/x": { getXAccessToken: async (a) => { const r = await refresh(a); return { accessToken: r.access_token, refreshToken: r.refresh_token, expiresAt: new Date(Date.now() + 7_200_000) }; } }, "@/lib/linkedin": {}, "@/lib/blueskyUpload": bluesky,
    "@/lib/pinterest": { refreshPinterestToken: refresh }, "@/lib/reconnectNotice": loadTs("src/lib/reconnectNotice.ts", { mocks: { "./supabaseAdmin": { supabaseAdmin: client }, "./email": email } }),
    "@/lib/nightlyJobAlert": { alertNightlyJob: async (report) => (alerts.push(report), true) },
  }, { env: { WORKER_SECRET: "s", NIGHTLY_FILE_CLEANUP: "on" } });
  const res = await route.exports.GET(new Request(`https://clipdash.test/api/worker/refresh-tokens?token=${token}`));
  return { d, emails, alerts, body: await res.json() };
}

test("a save that fails once is tried again; the new tokens are kept", async () => {
  const { d, body } = await nightly([acct("a1", { provider: "pinterest" })], { failSaves: 1 });
  assert.equal(d.tables.platform_accounts[0].refresh_token, "r2");
  assert.equal(body.refreshed, 1);
  assert.equal(body.ok, true);
});

test("tokens that can't be saved count as a failure, without a false reconnect email", async () => {
  const { body, emails } = await nightly([acct("a1", { provider: "pinterest" })], { failSaves: 2 });
  assert.equal(body.failed, 1);
  assert.equal(body.results[0].error, "Refreshed but could not save the new token");
  assert.equal(emails.length, 0);
});

test("X: starts from the login saved now, and saves both new tokens", async () => {
  const used = [];
  const { d, body } = await nightly([acct("a1")], { refresh: async (a) => { used.push(a.refreshToken); return { access_token: "new", refresh_token: "r2" }; } });
  assert.deepEqual(used, ["r-a1"]);
  assert.deepEqual([d.tables.platform_accounts[0].access_token, d.tables.platform_accounts[0].refresh_token], ["new", "r2"]);
  assert.equal(body.refreshed, 1);
});

test("a used-up X login sends the reconnect email", async () => {
  const { emails } = await nightly([acct("a1")], { refresh: async () => { throw new Error('X token refresh failed: 400 {"error":"invalid_request"}'); } });
  assert.deepEqual([...emails[0]], ["owner@example.test", "x"]);
});

test("the answer has no account ids or platform replies, and isn't 'ok' when most refreshes fail", async () => {
  const { body, alerts } = await nightly([acct("acct-1"), acct("acct-2"), acct("acct-3")], { refresh: async () => { throw new Error("X token refresh failed: 503 {\"detail\":\"secret-ish\"}"); } });
  assert.equal(body.ok, false);
  assert.equal(body.failed, 3);
  assert.doesNotMatch(JSON.stringify(body), /acct-|secret-ish/);
  assert.equal(alerts.length, 1, "the support inbox is told");
  assert.deepEqual(JSON.parse(JSON.stringify(alerts[0].platforms)), [{ provider: "x", tried: 3, failed: 3 }]);
  assert.doesNotMatch(JSON.stringify(alerts), /acct-|secret-ish/);
});

test("the support inbox hears about a job that can't read the accounts or stops, not about one dead login or a stranger's request", async () => {
  for (const breakRead of ["password is hunter2", "throw"]) {
    const { alerts, body } = await nightly([acct("a1")], { breakRead });
    assert.equal(body.ok, false);
    assert.equal(alerts.length, 1, breakRead);
    assert.equal(alerts[0].job, "refresh-tokens");
    assert.doesNotMatch(JSON.stringify(alerts), /hunter2|abc123/);
  }
  const oneDead = await nightly([acct("a1"), acct("a2")], { refresh: async (a) => { if (a.refreshToken === "r-a1") throw new Error("X token refresh failed: 400 {}"); return { access_token: "n", refresh_token: "r2" }; } });
  assert.deepEqual(oneDead.alerts, []);
  assert.deepEqual((await nightly([acct("a1")], { token: "wrong", breakRead: "down" })).alerts, []);
});

test("files Storage refused to delete are kept on record for the next night", async () => {
  const old = new Date(Date.now() - 10 * 86_400_000).toISOString();
  const { d, body } = await nightly([], {
    removeError: { message: "down" },
    extra: { uploads: [{ id: "up1", bucket: "clips", file_path: "t/x.mp4", storage_deleted: false }], scheduled_posts: [{ id: "p", upload_id: "up1", status: "posted", scheduled_for: old }] },
  });
  assert.equal(d.tables.uploads[0].storage_deleted, false);
  assert.equal(body.storage_cleanup.files_deleted, 0);
  assert.equal(body.storage_cleanup.errors, 1);
});

test("Bluesky: a post that renews the login at the same moment is not overwritten by the nightly run", async () => {
  const row = acct("b1", { provider: "bluesky" });
  let fake;
  const bluesky = { resolveBlueskyPdsServiceUrl: async () => "https://pds.test", refreshBlueskySession: async (_url, used) => {
    assert.equal(used, "r-b1");
    // Two posts went out while this renewal was under way.
    Object.assign(fake.platform_accounts[0], { access_token: "post-a", refresh_token: "post-r" });
    return { accessJwt: "night-a", refreshJwt: "night-r" };
  } };
  const { d, body } = await nightly([row], { bluesky, expose: (tables) => { fake = tables; } });
  assert.equal(d.tables.platform_accounts[0].refresh_token, "post-r");
  assert.equal(body.failed, 0);
});

test("Bluesky: the renewed pair is saved, starting from the login saved now", async () => {
  const bluesky = { resolveBlueskyPdsServiceUrl: async () => "https://pds.test", refreshBlueskySession: async () => ({ accessJwt: "night-a", refreshJwt: "night-r" }) };
  const { d, body } = await nightly([acct("b1", { provider: "bluesky" })], { bluesky });
  assert.deepEqual([d.tables.platform_accounts[0].access_token, d.tables.platform_accounts[0].refresh_token], ["night-a", "night-r"]);
  assert.equal(body.refreshed, 1);
});

test("a login the key can't open is reported and doesn't stop the others", async () => {
  const login = { SOCIAL_LOGIN_KEY: randomBytes(32).toString("base64") };
  const { d, body, alerts, emails } = await nightly([acct("a1", { refresh_token: "cdlogin:v1:other-key" }), acct("a2")], { login });
  assert.equal(d.tables.platform_accounts[1].refresh_token, "r2");
  assert.equal(d.tables.platform_accounts[0].refresh_token, "cdlogin:v1:other-key");
  assert.deepEqual([body.refreshed, body.failed], [1, 1]);
  assert.deepEqual(emails, [], "the customer can't fix this");
  assert.match(alerts[0].problem, /1 saved login could not be opened/);
});
