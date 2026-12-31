// Run: node --test scripts/test-posting-release-review.mjs
// The posting worker and the upload receipt where the free posts, unconfirmed YouTube uploads and
// render retries meet: nothing may stay stuck, and a passing database error never costs a post or a file.
import test from "node:test";
import assert from "node:assert/strict";
import { loadWorker, fixedDate, loadTs, loadModule, nextServer, teamAuthAs, UPLOAD_COLUMNS } from "./harness.mjs";
import { fakeSupabase } from "./fakeSupabase.mjs";
import * as rules from "../src/lib/postingRules.ts";
import { FREE_X_LINK, freePostRefusal } from "../src/lib/freePosts.ts";

const NOW = Date.parse("2026-12-25T18:05:00Z"); // a fifth minute: slow uploads are checked too
const ago = (min) => new Date(NOW - min * 60_000).toISOString();
const post = (over = {}) => ({ id: "p1", user_id: "u", team_id: "t", upload_id: "up1", provider: "youtube", status: "scheduled",
  platform_account_id: "a1", title: "T", description: "D", group_id: null, youtube_settings: {}, privacy_status: "private",
  scheduled_for: ago(10), last_error: null, ig_container_id: null, ig_container_created_at: null, ...over });
const FREE_TEAM = { id: "t", plan_status: "inactive", trial_ends_at: null, stripe_subscription_id: null };

/** `answer` replaces what one table answers: (query so far) => { data, error } or undefined to go on. */
async function run({ posts, teams = [], tables = {}, upload = {}, mocks = {}, answer = {}, onUploadRead }) {
  const provider = posts[0].provider;
  const d = fakeSupabase({ scheduled_posts: posts, teams, notification_preferences: [], ...tables,
    uploads: [{ id: "up1", team_id: "t", user_id: "u", bucket: "clips", file_path: "t/x.mp4", file_size: 10,
      render_status: null, render_started_at: null, storage_deleted: false, ...upload }],
    platform_accounts: [{ id: "a1", provider, team_id: "t", user_id: "u", refresh_token: "r", access_token: "a",
      expiry: "2099-01-01T00:00:00Z", platform_user_id: "42" }] },
  { users: { u: { id: "u", email: "u@example.test" } }, columns: { uploads: UPLOAD_COLUMNS } });
  const from = d.client.from;
  d.client.from = (table) => {
    if (table === "uploads") onUploadRead?.(d);
    if (!answer[table]) return from(table);
    const ops = [];
    const real = from(table);
    let current = real;
    const proxy = new Proxy({}, { get: (_, name) => {
      if (name === "then") return (ok, bad) => {
        const instead = answer[table](ops);
        return (instead ? Promise.resolve(instead) : Promise.resolve(current)).then(ok, bad);
      };
      return (...args) => { ops.push([name, ...args]); current = current[name](...args); return proxy; };
    } });
    return proxy;
  };
  const emails = [];
  const mail = (kind) => async (...a) => { emails.push([kind, ...a]); return true; };
  const w = await loadWorker(d.client, {
    "@/lib/email": { sendPostSuccessEmail: mail("posted"), sendPostFailedEmail: mail("failed"), sendReconnectEmail: mail("reconnect"), sendGroupSummaryEmail: mail("group") },
    ...mocks,
  }, { Date: fixedDate(NOW) });
  const res = await w.exports.GET(new Request("https://clipdash.test/api/worker/run-scheduled?token=s"));
  return { d, emails, calls: w.calls, body: await res.json(), row: d.tables.scheduled_posts.find((r) => r.id === posts[0].id) };
}

const youtubeAnswers = (items) => ({ "@/lib/youtube": {
  getYouTubeOAuthClient: async () => ({}), getYouTubeApi: () => ({ videos: { list: async () => ({ data: { items } }) } }),
} });

test("a YouTube upload whose video is gone from the channel ends after a day instead of staying in Posting", async () => {
  const held = (min) => post({ status: "ig_processing", ig_container_id: "v1", ig_container_created_at: ago(min) });
  const waiting = await run({ posts: [held(23 * 60)], mocks: youtubeAnswers([]) });
  assert.equal(waiting.row.status, "ig_processing", "a slow answer is still waited for");
  const gone = await run({ posts: [held(25 * 60)], mocks: youtubeAnswers([]) });
  assert.equal(gone.row.status, "failed");
  assert.match(gone.row.last_error, /^YouTube video not found/);
  assert.deepEqual(gone.emails.map(([k]) => k), ["failed"]);
  assert.equal(rules.retryMode(gone.row), "resend");
  // One YouTube still has is never given up on.
  const slow = await run({ posts: [held(25 * 60)], mocks: youtubeAnswers([{ status: { uploadStatus: "uploaded" } }]) });
  assert.equal(slow.row.status, "ig_processing");
});

test("an X post whose plan ended while X processed the video says so at once", async () => {
  const r = await run({ posts: [post({ provider: "x", status: "ig_processing", ig_container_id: "m1", ig_container_created_at: ago(3) })],
    teams: [{ id: "t", plan_status: "canceled" }],
    mocks: { "@/lib/xUpload": { checkXVideo: async () => assert.fail("X must not be asked"), createXVideoPost: async () => assert.fail("published") } } });
  assert.equal(r.row.status, "failed");
  assert.equal(r.row.last_error, rules.PLAN_ENDED_MESSAGE);
  assert.equal(r.row.ig_container_id, "m1");
});

const slots = (error) => ({ free_post_slots: () => ({ data: null, error }) });

test("free posts that can't be read put the post back for the next run; without the table the plan has ended", async () => {
  const brief = await run({ posts: [post()], teams: [FREE_TEAM], answer: slots({ code: "57014", message: "canceling statement due to statement timeout" }) });
  assert.equal(brief.row.status, "scheduled");
  assert.equal(brief.row.last_error, rules.briefRetryMessage(1));
  assert.deepEqual(brief.emails, []);
  for (const code of ["42P01", "PGRST205"]) {
    const unmigrated = await run({ posts: [post()], teams: [FREE_TEAM], answer: slots({ code, message: "missing" }) });
    assert.equal(unmigrated.row.last_error, rules.PLAN_ENDED_MESSAGE, code);
    assert.equal(unmigrated.calls.youtube.length, 0);
  }
  const reserved = await run({ posts: [post()], teams: [FREE_TEAM], tables: { free_post_slots: [{ team_id: "t", post_id: "p1", batch: "b" }] } });
  assert.equal(reserved.calls.youtube.length, 1);
});

test("a due post the free posts rule refuses fails with the reason instead of being claimed again every minute", async () => {
  const refuse = (code) => ({ scheduled_posts: (ops) => ops.some(([op, v]) => op === "update" && v.status === "posting")
    ? { data: null, error: { code: "P0001", message: code } } : undefined });
  for (const code of ["free_posts_used", "free_x_link"]) {
    const r = await run({ posts: [post()], teams: [FREE_TEAM], answer: refuse(code) });
    assert.equal(r.row.status, "failed", code);
    assert.equal(r.row.last_error, freePostRefusal(code).error);
    assert.equal(r.calls.youtube.length, 0);
  }
  assert.equal(freePostRefusal("free_x_link").error, FREE_X_LINK);
  const outage = await run({ posts: [post()], answer: { scheduled_posts: (ops) => ops.some(([op, v]) => op === "update" && v.status === "posting")
    ? { data: null, error: { message: "connection reset" } } : undefined } });
  assert.equal(outage.row.status, "scheduled", "any other error still waits for the next run");
});

test("a render retried just as its post comes due sends the post back to wait for the video", async () => {
  // The render has failed when the run looks, and is being made again once the post is claimed.
  const r = await run({ posts: [post()], upload: { render_status: "failed", render_started_at: ago(30) },
    onUploadRead: (d) => {
      if (d.tables.scheduled_posts[0].status !== "posting") return;
      Object.assign(d.tables.uploads[0], { render_status: "rendering", render_started_at: ago(0) });
    } });
  assert.equal(r.calls.youtube.length, 0, "no video exists yet");
  assert.equal(r.row.status, "scheduled");
  assert.equal(r.row.last_error, null);
  assert.deepEqual(r.emails, []);
});

test("an uploaded video is kept when the free posts can't be read; the receipt can be asked for again", async () => {
  const path = "t/1790000000000-a.mp4";
  const storageLimits = loadModule("src/lib/storageLimits.ts", {}).exports;
  const ownership = loadModule("src/lib/ownership.ts", {}).exports;
  const allowance = loadModule("src/lib/uploadAllowance.ts", { "@/lib/storageLimits": storageLimits, "@/lib/ownership": ownership }).exports;
  let down = true;
  const removed = [], uploads = [];
  const chain = (result) => new Proxy({}, { get: (_, name) => name === "then" ? (ok) => ok(result()) : (...a) => { if (name === "insert") uploads.push(a[0]); return chain(result); } });
  const db = {
    from: (table) => chain(() => table === "teams" ? { data: FREE_TEAM, error: null }
      : table === "free_post_slots" ? (down ? { data: null, error: { code: "57014", message: "timeout" } } : { data: [], error: null })
      : { data: uploads.length ? { id: uploads[0].id } : null, error: null }),
    storage: { from: () => ({ info: async () => ({ data: { size: 10, createdAt: new Date().toISOString() }, error: null }),
      remove: async (paths) => { removed.push(...paths); return { error: null }; } }) },
  };
  const common = { "next/server": nextServer, "@/lib/supabaseAdmin": { supabaseAdmin: db }, "@/lib/ownership": ownership,
    "@/lib/teamAuth": teamAuthAs({ teamId: "t", userId: "u", role: "owner" }),
    "@/lib/uploadAllowance": { ...allowance, activeStorageBytes: async () => 0 }, "@/lib/uploadsBucket": { getUploadsBucket: () => "clips" } };
  const load = (name) => loadTs(`src/app/api/uploads/${name}/route.ts`, { mocks: common }).POST;
  const send = async (handler) => handler(new Request("https://clipdash.test", { method: "POST", body: JSON.stringify({ bucket: "clips", file_path: path, file_size: 10,
    registration_id: "10f4eeac-70f3-45c0-9305-b21cd973a645" }) }));
  assert.ok((await send(load("check"))).status >= 500, "the check before an upload doesn't refuse it either");
  assert.ok((await send(load("create"))).status >= 500);
  assert.deepEqual(removed, []);
  down = false;
  assert.equal((await send(load("create"))).status, 200);
  assert.deepEqual(removed, []);
});
