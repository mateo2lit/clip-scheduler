// Run: node --test scripts/test-nightly-alerts.mjs
// A failed nightly job emails the support inbox at most once a day, and the nightly follower job
// tells owners about YouTube and TikTok logins that are gone, only on the platform's own word.
import test from "node:test";
import assert from "node:assert/strict";
import { loadTs } from "./harness.mjs";
import { fakeSupabase } from "./fakeSupabase.mjs";

const HOUR = 3_600_000;
const NOW = Date.parse("2026-12-25T06:00:00Z");
const at = (ms) => new Date(NOW + ms).toISOString();

// ── The alert itself ─────────────────────────────────────────────────────────

function alerter(rows, { accepted = true, columns = {}, broken = false } = {}) {
  const d = fakeSupabase({ system_alerts: rows }, { unique: { system_alerts: [["key"]] }, columns });
  const sent = [];
  const client = broken ? { from: () => { throw new Error("relation system_alerts does not exist"); } } : d.client;
  const alert = (ms) => loadTs("src/lib/nightlyJobAlert.ts", { now: NOW + ms, mocks: {
    "./supabaseAdmin": { supabaseAdmin: client },
    "./email": { sendNightlyJobAlertEmail: async (r) => (sent.push(r), accepted) },
  } }).alertNightlyJob({ job: "refresh-tokens", problem: "It failed." });
  return { d, sent, alert };
}

test("the first failure is emailed without any setup; the next one that day is not; the next night's is", async () => {
  const { d, sent, alert } = alerter([{ key: "stuck_posts", last_sent_at: at(0) }]);
  assert.equal(await alert(0), true);
  assert.equal(await alert(5 * HOUR), false);
  assert.equal(await alert(24 * HOUR), true);
  assert.equal(sent.length, 2);
  assert.equal(d.tables.system_alerts.length, 2, "the other alert's row is untouched");
});

test("an alert the mail service refused is tried again at the next failure", async () => {
  const { d, sent, alert } = alerter([], { accepted: false });
  assert.equal(await alert(0), false);
  assert.equal(d.tables.system_alerts[0].last_sent_at, new Date(0).toISOString());
  await alert(HOUR);
  assert.equal(sent.length, 2);
});

test("without the alerts table nothing is sent, and the job carries on", async () => {
  const { sent, alert } = alerter([], { broken: true });
  assert.equal(await alert(0), false);
  assert.equal(sent.length, 0);
});

// ── Dead YouTube and TikTok logins ───────────────────────────────────────────

const acct = (over) => ({ id: "a1", provider: "youtube", team_id: "t", refresh_token: "r1", access_token: "at", expiry: at(20 * HOUR), last_reconnect_email_at: null, ...over });

async function followers(account, answers, { tiktokRefresh, during, plan = "active" } = {}) {
  const d = fakeSupabase({ platform_accounts: [account], teams: [{ id: "t", owner_id: "u", plan_status: plan }], notification_preferences: [], competitor_profiles: [] },
    { users: { u: { id: "u", email: "owner@example.test" } } });
  const from = d.client.from;
  // The fake has no upsert; snapshots aren't under test here.
  const client = { ...d.client, from: (t) => (t === "follower_snapshots" ? { upsert: async () => ({ error: null }) } : from(t)) };
  const emails = [];
  const urls = [];
  const route = loadTs("src/app/api/worker/follower-snapshots/route.ts", {
    now: NOW, env: { WORKER_SECRET: "s" },
    mocks: {
      "next/server": { NextResponse: { json: (b, i) => Response.json(b, i) } },
      "@/lib/supabaseAdmin": { supabaseAdmin: client }, "./supabaseAdmin": { supabaseAdmin: client },
      "@/lib/competitorFetchers": { fetchPublicProfile: async () => null },
      "@/lib/x": {}, "@/lib/tiktok": { getTikTokAccessToken: tiktokRefresh ?? (async (a) => ({ accessToken: a.accessToken, refreshToken: a.refreshToken })) },
      "./email": { sendReconnectEmail: async (...a) => { emails.push(a); return true; }, sendNightlyJobAlertEmail: async () => true },
    },
    fetch: async (url) => {
      urls.push(String(url));
      during?.(d);
      const [status, body] = answers.shift() ?? assert.fail(`unexpected request ${url}`);
      if (status === "lost") throw new Error("fetch failed");
      return Response.json(body, { status });
    },
  });
  const res = await route.POST(new Request("https://clipdash.test/api/worker/follower-snapshots", { method: "POST", headers: { authorization: "Bearer s" } }));
  assert.equal(res.status, 200);
  return { emails: emails.map((e) => [...e]), row: d.tables.platform_accounts[0], urls };
}

const GONE = [400, { error: "invalid_grant", error_description: "Token has been expired or revoked." }];
const told = [["owner@example.test", "youtube"]];

test("YouTube: a revoked login emails the owner and marks the account, once a week", async () => {
  const first = await followers(acct(), [GONE]);
  assert.deepEqual(first.emails, told);
  assert.equal(first.row.last_reconnect_email_at, at(0));
  assert.equal(first.row.refresh_token, "r1", "the saved login is not touched");
  assert.deepEqual((await followers(acct({ last_reconnect_email_at: at(-3 * 24 * HOUR) }), [GONE])).emails, []);
  assert.deepEqual((await followers(acct({ last_reconnect_email_at: at(-8 * 24 * HOUR) }), [GONE])).emails, told);
});

test("only customers are emailed: not a team whose plan ended or that never had one", async () => {
  for (const plan of ["canceled", "inactive", null]) assert.deepEqual((await followers(acct(), [GONE], { plan })).emails, [], String(plan));
  for (const plan of ["trialing", "past_due"]) assert.deepEqual((await followers(acct(), [GONE], { plan })).emails, told, plan);
});

test("YouTube: an outage, a rate limit or our own bad settings never read as a dead login", async () => {
  for (const answer of [["lost"], [503, { error: "backend_error" }], [429, {}], [401, { error: "invalid_client" }]]) {
    const r = await followers(acct(), [answer]);
    assert.deepEqual(r.emails, [], String(answer[0]));
    assert.equal(r.row.last_reconnect_email_at, null);
  }
});

test("YouTube: a login that works takes the notice back", async () => {
  const r = await followers(acct({ last_reconnect_email_at: at(-24 * HOUR) }), [[200, { access_token: "x" }], [200, { items: [{ statistics: { subscriberCount: "5" } }] }]]);
  assert.equal(r.row.last_reconnect_email_at, null);
});

test("an account reconnected while the job was running is left alone", async () => {
  const r = await followers(acct(), [GONE], { during: (d) => { d.tables.platform_accounts[0].refresh_token = "r2"; } });
  assert.deepEqual(r.emails, []);
});

const tiktok = (over) => acct({ provider: "tiktok", ...over });

test("TikTok: a login TikTok refuses emails the owner, without an extra renewal", async () => {
  let renewals = 0;
  const refused = await followers(tiktok(), [[401, { error: { code: "access_token_invalid" } }]], { tiktokRefresh: async (a) => { renewals++; return { accessToken: a.accessToken, refreshToken: a.refreshToken }; } });
  assert.deepEqual(refused.emails, [["owner@example.test", "tiktok"]]);
  assert.equal(renewals, 1, "only the one this job always asks for");
});

test("TikTok: a refresh token that ran out emails the owner; a failed renewal for another reason doesn't", async () => {
  const renewal = (message) => followers(tiktok(), [], { tiktokRefresh: async () => { throw new Error(message); } });
  assert.equal((await renewal("TikTok token refresh error: invalid_grant - Refresh token is invalid or expired.")).emails.length, 1);
  for (const m of ["TikTok token refresh failed: 503 busy", "TikTok token refresh failed: no answer within 20 seconds", "TikTok token refresh error: invalid_client - Client key is wrong"]) {
    assert.deepEqual((await renewal(m)).emails, [], m);
  }
});

test("TikTok: a missing permission is not a dead login", async () => {
  assert.deepEqual((await followers(tiktok(), [[401, { error: { code: "scope_not_authorized" } }]])).emails, []);
});
