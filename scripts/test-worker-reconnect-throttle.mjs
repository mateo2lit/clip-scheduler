// Run: node --test scripts/test-worker-reconnect-throttle.mjs
// The worker sends at most one "reconnect your account" email per account per 24 hours. The
// account's last_reconnect_email_at is claimed by a conditional update before sending (so two runs
// can't both send) and given back if the email was not accepted. Any database error, a missing
// column included, sends as before. Reconnecting an account clears the marker.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { loadWorker, loadTs, root } from "./harness.mjs";
import { fakeSupabase } from "./fakeSupabase.mjs";

const HOUR = 3_600_000;
const agoIso = (ms) => new Date(Date.now() - ms).toISOString();
const post = (id, over = {}) => ({ id, user_id: "u", team_id: "t", upload_id: "up1", provider: "youtube", status: "scheduled",
  platform_account_id: "a1", title: "T", description: "", group_id: null, youtube_settings: {}, privacy_status: "private",
  scheduled_for: agoIso(HOUR), last_error: null, ig_container_created_at: null, source: "web", pending_since: null, ...over });

// No refresh token: the post fails with "youtube not connected …", a reconnect-type error.
const account = (over = {}) => ({ id: "a1", provider: "youtube", team_id: "t", user_id: "u", refresh_token: null, access_token: null,
  expiry: null, platform_user_id: "ch1", page_id: null, page_access_token: null, ig_user_id: null, last_reconnect_email_at: null, ...over });

const ACCOUNT_COLUMNS = ["id", "provider", "team_id", "user_id", "refresh_token", "access_token", "expiry", "platform_user_id",
  "page_id", "page_access_token", "ig_user_id", "updated_at"];

function db(posts, acct, { withoutColumn = false } = {}) {
  return fakeSupabase({
    scheduled_posts: posts,
    uploads: [{ id: "up1", team_id: "t", bucket: "clips", file_path: "t/x.mp4", file_size: 10, render_status: null, storage_deleted: false }],
    platform_accounts: [acct],
    notification_preferences: [],
  }, {
    users: { u: { id: "u", email: "owner@example.test" } },
    columns: withoutColumn ? { platform_accounts: ACCOUNT_COLUMNS } : {},
  });
}

async function run(d, { accepted = true } = {}) {
  const reconnects = [];
  const failed = [];
  const noop = async () => {};
  const w = await loadWorker(d.client, {
    "@/lib/email": {
      sendPostSuccessEmail: noop,
      sendPostFailedEmail: async (...a) => { failed.push(a); },
      sendReconnectEmail: async (...a) => { reconnects.push(a); return accepted; },
      sendGroupSummaryEmail: noop,
    },
  });
  await w.exports.GET(new Request("https://clipdash.test/api/worker/run-scheduled?token=s"));
  return { reconnects, failed, marker: d.tables.platform_accounts[0].last_reconnect_email_at };
}

test("several failed posts on one account in a run send one reconnect email and set the marker", async () => {
  const d = db([post("p1"), post("p2"), post("p3")], account());
  const { reconnects, marker } = await run(d);
  assert.equal(reconnects.length, 1);
  assert.deepEqual([...reconnects[0]], ["owner@example.test", "youtube"]);
  assert.ok(marker && Date.now() - Date.parse(marker) < 60_000);
});

test("no email while the account was emailed within 24 hours", async () => {
  const recent = agoIso(2 * HOUR);
  const d = db([post("p1")], account({ last_reconnect_email_at: recent }));
  const { reconnects, marker } = await run(d);
  assert.equal(reconnects.length, 0);
  assert.equal(marker, recent);
});

test("an email older than 24 hours allows a new one, and the marker moves on", async () => {
  const old = agoIso(25 * HOUR);
  const d = db([post("p1")], account({ last_reconnect_email_at: old }));
  const { reconnects, marker } = await run(d);
  assert.equal(reconnects.length, 1);
  assert.ok(Date.parse(marker) > Date.parse(old));
});

test("an email that was not accepted gives the marker back", async () => {
  const d = db([post("p1")], account());
  const { reconnects, marker } = await run(d, { accepted: false });
  assert.equal(reconnects.length, 1);
  assert.equal(marker, null);
});

test("without the column (or on any database error) every failure emails, as before", async () => {
  const acct = account();
  delete acct.last_reconnect_email_at;
  const d = db([post("p1"), post("p2")], acct, { withoutColumn: true });
  const { reconnects } = await run(d);
  assert.equal(reconnects.length, 2);
});

test("a group's summary sends one reconnect email for its failed posts on the same account", async () => {
  const d = db([post("p1", { group_id: "g1" }), post("p2", { group_id: "g1" })], account());
  const { reconnects } = await run(d);
  assert.equal(reconnects.length, 1);
});

test("a post with no account still sends, as before", async () => {
  const d = db([post("p1", { platform_account_id: null }), post("p2", { platform_account_id: null })], account({ team_id: "other" }));
  const { reconnects } = await run(d);
  assert.equal(reconnects.length, 2);
});

test("sendReconnectEmail reports whether the email was accepted", () => {
  const src = fs.readFileSync(path.join(root, "src/lib/email.ts"), "utf8");
  const fn = src.slice(src.indexOf("export async function sendReconnectEmail"));
  assert.match(fn.slice(0, fn.indexOf("\n}\n")), /return await sendEmail\(to, "Platform reconnection needed", rendered\);/);
});

test("every OAuth save of an account clears the marker, so a reconnect clears needs_reconnect", () => {
  const files = ["bluesky/connect", "facebook/callback", "instagram/callback", "linkedin/callback", "pinterest/callback",
    "snapchat/callback", "tiktok/callback", "x/callback", "youtube/callback"];
  for (const f of files) {
    const src = fs.readFileSync(path.join(root, `src/app/api/auth/${f}/route.ts`), "utf8");
    assert.match(src, /last_reconnect_email_at: null,/, f);
  }
  // The API's own reading of the marker, on branches that have it.
  if (!fs.existsSync(path.join(root, "src/lib/services/accounts.ts"))) return;
  const { needsReconnect } = loadTs("src/lib/services/accounts.ts", { mocks: { "@/lib/supabaseAdmin": { supabaseAdmin: {} } } });
  const NOW = Date.now();
  for (const provider of ["youtube", "tiktok", "x", "bluesky", "instagram"]) {
    // Right after a reconnect: marker cleared by the save.
    assert.equal(needsReconnect({ id: "a", provider, user_id: "u", team_id: "t", profile_name: null, label: null,
      expiry: new Date(NOW + HOUR).toISOString(), last_reconnect_email_at: null }, NOW), false, provider);
  }
});
