// Run: node --test scripts/test-refresh-tokens.mjs
// The nightly token refresh: renewed tokens are saved or the account is reported as failed, a
// broken job doesn't answer "ok", and its answer carries no account ids (a workflow prints it).
import test from "node:test";
import assert from "node:assert/strict";
import { loadModule, nextServer, UPLOAD_COLUMNS } from "./harness.mjs";
import { fakeSupabase } from "./fakeSupabase.mjs";

const acct = (id, over = {}) => ({ id, provider: "x", team_id: "t", user_id: "u", access_token: "a", refresh_token: `r-${id}`, expiry: null,
  platform_user_id: id, page_id: null, last_reconnect_email_at: null, ...over });

async function nightly(accounts, { refresh = async () => ({ access_token: "new", refresh_token: "r2", expires_in: 7200 }), failSaves = 0, removeError = null, extra = {} } = {}) {
  const d = fakeSupabase({ platform_accounts: accounts, uploads: [], scheduled_posts: [], ai_clip_audio_chunks: [], notification_preferences: [],
    teams: [{ id: "t", owner_id: "u" }], ...extra }, { users: { u: { id: "u", email: "owner@example.test" } }, columns: { uploads: UPLOAD_COLUMNS } });
  let left = failSaves;
  const client = { ...d.client, from: (table) => {
    const q = d.client.from(table);
    if (table !== "platform_accounts") return q;
    return new Proxy(q, { get: (t, p) => p === "update" && left > 0
      ? () => { left--; return { eq: async () => ({ error: { message: "JWT expired" } }) }; } : t[p] });
  } };
  if (removeError) client.storage = { from: () => ({ remove: async () => ({ data: null, error: removeError }) }) };
  const emails = [];
  const route = loadModule("src/app/api/worker/refresh-tokens/route.ts", {
    "next/server": nextServer, "@/lib/supabaseAdmin": { supabaseAdmin: client },
    "@/lib/facebook": {}, "@/lib/instagram": {}, "@/lib/x": { getXAccessToken: async (a) => { const r = await refresh(a); return { accessToken: r.access_token, refreshToken: r.refresh_token, expiresAt: new Date(Date.now() + 7_200_000) }; } }, "@/lib/linkedin": {}, "@/lib/blueskyUpload": {},
    "@/lib/pinterest": { refreshPinterestToken: refresh }, "@/lib/email": { sendReconnectEmail: async (...a) => { emails.push(a); return true; } },
  }, { env: { WORKER_SECRET: "s", NIGHTLY_FILE_CLEANUP: "on" } });
  const res = await route.exports.GET(new Request("https://clipdash.test/api/worker/refresh-tokens?token=s"));
  return { d, emails, body: await res.json() };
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
  const { body } = await nightly([acct("acct-1"), acct("acct-2"), acct("acct-3")], { refresh: async () => { throw new Error("X token refresh failed: 503 {\"detail\":\"secret-ish\"}"); } });
  assert.equal(body.ok, false);
  assert.equal(body.failed, 3);
  assert.doesNotMatch(JSON.stringify(body), /acct-|secret-ish/);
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
