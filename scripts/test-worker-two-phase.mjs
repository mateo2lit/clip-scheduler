// Run: node --test scripts/test-worker-two-phase.mjs
// The posting worker against an in-memory database: X and Pinterest videos are uploaded in one run
// and posted in a later one, passing errors are tried again only while nothing can be public,
// posts of an ended plan don't go out, and several posts are handled at once but never two on the
// same account.
import test from "node:test";
import assert from "node:assert/strict";
import { loadWorker, fixedDate, UPLOAD_COLUMNS } from "./harness.mjs";
import { fakeSupabase } from "./fakeSupabase.mjs";
import * as rules from "../src/lib/postingRules.ts";

const NOW = Date.parse("2026-12-25T18:01:00Z"); // not a fifth minute
const FIFTH = NOW + 4 * 60_000;
const ago = (min) => new Date(NOW - min * 60_000).toISOString();

const post = (over = {}) => ({ id: "p1", user_id: "u", team_id: "t", upload_id: "up1", provider: "x", status: "scheduled",
  platform_account_id: "a1", title: "T", description: "D", group_id: null, youtube_settings: {}, privacy_status: "private",
  scheduled_for: ago(10), last_error: null, ig_container_id: null, ig_container_created_at: null, ...over });
const processing = (over) => post({ status: "ig_processing", ig_container_id: "m1", ig_container_created_at: ago(3), ...over });
const account = (over = {}) => ({ id: "a1", provider: "x", team_id: "t", user_id: "owner", refresh_token: "r", access_token: "a",
  expiry: "2099-01-01T00:00:00Z", platform_user_id: "42", ig_user_id: "ig", page_id: "pg", page_access_token: "pt", ...over });

/** Runs `make` with timers of 10 s and more cut to 20 ms, for code that keeps the timers it was given. */
async function withShortTimers(make) {
  const real = globalThis.setTimeout;
  globalThis.setTimeout = (fn, ms, ...rest) => real(fn, ms >= 10_000 ? 20 : ms, ...rest);
  try { return await make(); } finally { globalThis.setTimeout = real; }
}

/** `started` gets the database and a way to run the worker again on it, before the run begins. */
async function run({ posts, accounts, teams = [], mocks = {}, now = NOW, edit, query = "", shortTimers = false, started }) {
  const uploads = [{ id: "up1", team_id: "t", user_id: "u", bucket: "clips", file_path: "t/x.mp4", file_size: 10, render_status: null, storage_deleted: false }];
  const provider = posts[0].provider;
  const d = fakeSupabase({ scheduled_posts: posts, uploads, platform_accounts: accounts ?? [account({ provider })], notification_preferences: [], teams },
    { users: { u: { id: "u", email: "u@example.test" } }, columns: { uploads: UPLOAD_COLUMNS } });
  const emails = [];
  const mail = (kind) => async (...a) => { emails.push([kind, ...a]); return true; };
  edit?.(d);
  const load = () => loadWorker(d.client, {
    "@/lib/email": { sendPostSuccessEmail: mail("posted"), sendPostFailedEmail: mail("failed"), sendReconnectEmail: mail("reconnect"), sendGroupSummaryEmail: mail("group") },
    ...mocks,
  }, { Date: fixedDate(now) });
  const w = await (shortTimers ? withShortTimers(load) : load());
  const get = (worker) => worker.exports.GET(new Request(`https://clipdash.test/api/worker/run-scheduled?token=s${query}`));
  started?.({ d, again: async () => get(await load()) });
  const res = await get(w);
  return { d, emails, body: await res.json(), row: (id = "p1") => d.tables.scheduled_posts.find((r) => r.id === id) };
}

/** Both platforms, driven the same way: `video` is what the check answers, `publish` makes the post. */
const PLATFORMS = {
  x: ({ start, video, publish }) => ({ "@/lib/xUpload": {
    startXVideo: start, checkXVideo: async () => { if (video instanceof Error) throw video; return video; },
    createXVideoPost: async (a) => ({ tweetId: await publish(a) }),
  } }),
  pinterest: ({ start, video, publish }) => ({ "@/lib/pinterestUpload": {
    startPinterestVideo: start, checkPinterestVideo: async () => { if (video instanceof Error) throw video; return video; },
    pinterestCoverUrl: async (bucket, path) => `https://s.test/${bucket}/${path}`,
    createPinterestPin: async (a) => ({ platform_post_id: await publish(a) }),
  } }),
};
const NAMES = Object.keys(PLATFORMS);
const settings = { pinterest_settings: { board_id: "b1" }, x_settings: {} };
const ready = { status: "ready" };
const publishes = (id, seen = []) => async (a) => { a.onPublish(); seen.push(a); return id; };
/** Counts how often the post was made. The worker catches errors, so throwing here would prove nothing. */
function counter() {
  const publish = async (a) => { publish.calls++; a?.onPublish?.(); return `live${publish.calls}`; };
  publish.calls = 0;
  return publish;
}
const fails = (message) => async (a) => { a.onPublish(); throw new Error(message); };

for (const provider of NAMES) {
  const mocksFor = PLATFORMS[provider];

  test(`${provider}: the first run only uploads and saves the media id; nothing is posted or emailed`, async () => {
    const publish = counter();
    const r = await run({ posts: [post({ provider, ...settings })], mocks: mocksFor({ start: async () => ({ mediaId: "m7" }), video: ready, publish }) });
    assert.equal(publish.calls, 0);
    assert.equal(r.row().status, "ig_processing");
    assert.equal(r.row().ig_container_id, "m7");
    assert.deepEqual(r.emails, []);
  });

  test(`${provider}: a video that is still being processed waits, without an end only up to the limit`, async () => {
    const publish = counter();
    const mocks = mocksFor({ video: { status: "processing" }, publish });
    assert.equal((await run({ posts: [processing({ provider, ...settings })], mocks })).row().status, "ig_processing");
    const late = await run({ posts: [processing({ provider, ...settings, ig_container_created_at: ago(70) })], mocks, now: FIFTH });
    assert.equal(late.row().status, "failed");
    assert.equal(late.row().last_error, rules.stillProcessingMessage(provider));
    assert.equal(rules.retryMode(late.row()), "recheck", "Retry checks on it instead of uploading again");
    assert.equal(publish.calls, 0);
  });

  test(`${provider}: once ready, the row is taken and then posted once`, async () => {
    let d;
    let during;
    const seen = [];
    const r = await run({ posts: [processing({ provider, ...settings, thumbnail_path: "t/th.jpg" })], edit: (x) => { d = x; },
      mocks: mocksFor({ video: ready, publish: async (a) => { during = d.tables.scheduled_posts[0].status; return publishes("live1", seen)(a); } }) });
    assert.equal(during, "posting");
    assert.equal(r.row().status, "posted");
    assert.equal(r.row().platform_post_id, "live1");
    assert.equal(r.row().last_error, null);
    assert.equal(r.row().ig_container_created_at, ago(3), "still when the platform got the video");
    assert.equal(seen.length, 1);
    assert.equal(seen[0].mediaId, "m1");
    assert.deepEqual(r.emails.map(([k]) => k), ["posted"]);
    if (provider === "x") assert.equal(seen[0].text, "T\n\nD");
    else assert.equal(seen[0].coverImageUrl, "https://s.test/clips/t/th.jpg");
  });

  test(`${provider}: when a second run starts while the first asks about the video, the post is made once`, async () => {
    const publish = counter();
    const mocks = mocksFor({ video: ready, publish });
    const lib = Object.values(mocks)[0];
    let again;
    let nested = false;
    const check = async () => {
      // The second run goes all the way through before the first one gets its answer.
      if (!nested) { nested = true; await again(); }
      return ready;
    };
    if (provider === "x") lib.checkXVideo = check; else lib.checkPinterestVideo = check;
    const r = await run({ posts: [processing({ provider, ...settings })], mocks, started: (s) => { again = s.again; } });
    assert.equal(publish.calls, 1);
    assert.equal(r.row().status, "posted");
    assert.equal(r.row().platform_post_id, "live1");
    assert.deepEqual(r.emails.map(([k]) => k), ["posted"]);
  });

  test(`${provider}: with the answer to publishing lost, it is never sent again and the owner is told to check`, async () => {
    for (const message of ["fetch failed", "terminated", "post failed: 503 upstream", "Unexpected token < in JSON"]) {
      const r = await run({ posts: [processing({ provider, ...settings })], mocks: mocksFor({ video: ready, publish: fails(message) }) });
      assert.equal(r.row().status, "failed", message);
      assert.match(r.row().last_error, /may have been published.*Check the platform before retrying/, message);
    }
  });

  test(`${provider}: refused for now, or stopped before publishing, it waits for the next run with its start time`, async () => {
    const start = ago(3);
    for (const publish of [fails("post failed: 429 slow down"), async () => { throw new Error("fetch failed"); }]) {
      const r = await run({ posts: [processing({ provider, ...settings, ig_container_created_at: start })], mocks: mocksFor({ video: ready, publish }) });
      assert.equal(r.row().status, "ig_processing");
      assert.equal(r.row().ig_container_created_at, start);
      assert.equal(r.row().last_error, null);
    }
  });

  test(`${provider}: a refusal fails with its reason and keeps the video; a rejected video is sent again`, async () => {
    const refused = await run({ posts: [processing({ provider, ...settings })], mocks: mocksFor({ video: ready, publish: fails("post failed: 403 not allowed") }) });
    assert.equal(refused.row().last_error, "post failed: 403 not allowed");
    assert.equal(rules.retryMode(refused.row()), "recheck");
    const rejected = await run({ posts: [processing({ provider, ...settings })], mocks: mocksFor({ video: { status: "failed", rejected: true, error: "couldn't process" } }) });
    assert.equal(rejected.row().status, "failed");
    assert.equal(rules.retryMode(rejected.row()), "resend");
  });

  test(`${provider}: refused for coming too soon until the time limit, it fails with that reason`, async () => {
    const late = { provider, ...settings, ig_container_created_at: ago(70) };
    const r = await run({ posts: [processing(late)], mocks: mocksFor({ video: ready, publish: fails("post failed: 429 slow down") }), now: FIFTH });
    assert.equal(r.row().status, "failed");
    assert.equal(r.row().last_error, "post failed: 429 slow down");
    assert.equal(rules.retryMode(r.row()), "recheck");
  });

  test(`${provider}: refused because the video itself is no good, Retry uploads it again`, async () => {
    const r = await run({ posts: [processing({ provider, ...settings })], mocks: mocksFor({ video: ready, publish: fails('post failed: 400 {"message":"Your media IDs are invalid."}') }) });
    assert.equal(r.row().status, "failed");
    assert.equal(rules.retryMode(r.row()), "resend");
    const other = await run({ posts: [processing({ provider, ...settings })], mocks: mocksFor({ video: ready, publish: fails("post failed: 400 text too long") }) });
    assert.equal(rules.retryMode(other.row()), "recheck");
  });

  test(`${provider}: a dead login asks for a reconnect; an outage while checking changes nothing`, async () => {
    const dead = await run({ posts: [processing({ provider, ...settings })], mocks: mocksFor({ video: new Error("Please reconnect your account.") }) });
    assert.equal(dead.row().last_error, rules.reconnectToConfirmMessage(provider));
    assert.equal(dead.emails[0][0], "reconnect");
    const outage = await run({ posts: [processing({ provider, ...settings })], mocks: mocksFor({ video: new Error("fetch failed") }) });
    assert.equal(outage.row().status, "ig_processing");
  });
}

test("x: our own allowance being used up is said at once, not waited for", async () => {
  const r = await run({ posts: [processing({})], mocks: PLATFORMS.x({ video: ready, publish: fails('X tweet post failed: 429 {"title":"UsageCapExceeded"}') }) });
  assert.equal(r.row().status, "failed");
  assert.match(r.row().last_error, /UsageCapExceeded/);
});

test("x: when X knows nothing about the video, the post is tried once; a refusal ends it and Retry uploads again", async () => {
  const unknown = { status: "ready", unknown: true };
  const publish = counter();
  assert.equal((await run({ posts: [processing({})], mocks: PLATFORMS.x({ video: unknown, publish }) })).row().status, "posted");
  assert.equal(publish.calls, 1);
  let tries = 0;
  const refuse = async (a) => { tries++; a.onPublish(); throw new Error("X tweet post failed: 403 not allowed"); };
  const r = await run({ posts: [processing({})], mocks: PLATFORMS.x({ video: unknown, publish: refuse }) });
  assert.equal(tries, 1);
  assert.equal(r.row().status, "failed");
  assert.equal(rules.retryMode(r.row()), "resend");
  const lost = await run({ posts: [processing({})], mocks: PLATFORMS.x({ video: unknown, publish: fails("fetch failed") }) });
  assert.match(lost.row().last_error, /may have been published/);
});

// ── Platforms that don't answer ──────────────────────────────────────────────

const never = () => new Promise(() => {});
const tiktokCheck = (check) => ({ "@/lib/tiktokUpload": { checkTikTokPublishStatus: check } });
const tiktokAccounts = (n) => Array.from({ length: n }, (_, i) => account({ id: `a${i}`, provider: "tiktok" }));
const noAnswer = async () => { throw Object.assign(new Error("The operation was aborted due to timeout"), { name: "TimeoutError" }); };

test("YouTube that never answers: the run ends, the upload waits, and the due post goes out", async () => {
  const silent = { "@/lib/youtube": { getYouTubeOAuthClient: async () => ({}), getYouTubeApi: () => ({ videos: { list: never } }) } };
  for (const lib of [silent, { "@/lib/youtube": { getYouTubeOAuthClient: never, getYouTubeApi: () => ({}) } }]) {
    const r = await run({ shortTimers: true, posts: [processing({ provider: "youtube" }), post({ id: "due", platform_account_id: "a2" })], accounts: [account({ provider: "youtube" }), account({ id: "a2" })],
      mocks: { ...lib, ...PLATFORMS.x({ start: async () => ({ mediaId: "m" }) }) } });
    assert.equal(r.row().status, "ig_processing");
    assert.equal(r.row("due").ig_container_id, "m");
  }
});

test("a check that never ends can't hold up due posts, except on its own account", async () => {
  let d;
  const posts = [processing({ provider: "tiktok" }), post({ id: "same" }), post({ id: "due", platform_account_id: "a2" })];
  // This run can't finish; what counts is what happens meanwhile.
  run({ shortTimers: true, posts, accounts: [account({ provider: "tiktok" }), account({ id: "a2" })], started: (s) => { d = s.d; },
    mocks: { ...tiktokCheck(never), ...PLATFORMS.x({ start: async () => ({ mediaId: "m" }) }) } });
  const status = (id) => d?.tables.scheduled_posts.find((r) => r.id === id).status;
  for (let i = 0; i < 100 && status("due") !== "ig_processing"; i++) await new Promise((r) => setTimeout(r, 20));
  assert.equal(status("due"), "ig_processing");
  assert.equal(status("same"), "scheduled");
  assert.equal(status("p1"), "ig_processing");
});

test("the run answers only after its last check has saved its post, whatever else there was to do", async () => {
  const slowCheck = tiktokCheck(async () => { await new Promise((r) => setTimeout(r, 200)); return { status: "posted" }; });
  const slow = processing({ id: "slow", provider: "tiktok" });
  const due = post({ id: "due", platform_account_id: "a2" });
  const cases = {
    "nothing due": { posts: [slow] },
    "a due post": { posts: [slow, due] },
    "due posts can't be read": { posts: [slow, due], edit: (d) => {
      const from = d.client.from;
      const broken = new Proxy({}, { get: (_, p) => (p === "then" ? (ok) => ok({ data: null, error: { message: "down" } }) : () => broken) });
      // Only the list of due posts asks for "scheduled_for up to now" without changing anything.
      d.client.from = (t) => {
        const q = from(t);
        if (t !== "scheduled_posts") return q;
        return new Proxy(q, { get: (_, p) => (p !== "select" ? q[p] : (...a) => {
          q.select(...a);
          return new Proxy(q, { get: (_q, m) => (m === "in" ? (col, v) => (col === "status" && v.includes("scheduled") ? broken : q.in(col, v)) : q[m]) });
        }) });
      };
    } },
  };
  for (const [name, setup] of Object.entries(cases)) {
    let d;
    // With the time for checks cut to 20 ms, the run goes on while the check is still out.
    const r = await run({ shortTimers: true, accounts: [account({ provider: "tiktok" }), account({ id: "a2" })], started: (s) => { d = s.d; },
      mocks: { ...slowCheck, ...PLATFORMS.x({ start: async () => ({ mediaId: "m" }) }) }, ...setup });
    assert.equal(d.tables.scheduled_posts.find((p) => p.id === "slow").status, "posted", name);
    assert.equal(r.body.ok, name !== "due posts can't be read", name);
  }
});

test("a platform that stopped answering is asked only a few times per run", async () => {
  let asked = 0;
  const posts = Array.from({ length: 12 }, (_, i) => processing({ id: `p${i}`, provider: "tiktok", platform_account_id: `a${i}` }));
  const r = await run({ posts, accounts: tiktokAccounts(12), mocks: tiktokCheck(async () => { asked++; return noAnswer(); }) });
  assert.ok(asked >= 2 && asked <= 4, `asked ${asked} times`);
  assert.ok(posts.every((p) => r.row(p.id).status === "ig_processing"));
  assert.deepEqual(r.emails, []);
});

test("the time limit ends a post even when the platform never answers about it", async () => {
  const posts = Array.from({ length: 6 }, (_, i) => processing({ id: `p${i}`, provider: "tiktok", platform_account_id: `a${i}`, ig_container_created_at: ago(130) }));
  const r = await run({ posts, accounts: tiktokAccounts(6), mocks: tiktokCheck(noAnswer), now: FIFTH });
  for (const p of posts) {
    assert.equal(r.row(p.id).status, "failed");
    assert.equal(r.row(p.id).last_error, rules.couldNotConfirmMessage("tiktok"));
  }
});

// ── Trying again after a passing error ───────────────────────────────────────

const uploadFails = (message) => PLATFORMS.x({ start: async () => { throw new Error(message); } });

test("a passing error before anything could be public puts the post back, three times at most", async () => {
  let row = post({ scheduled_for: ago(10) });
  for (let attempt = 1; attempt <= 3; attempt++) {
    const r = await run({ posts: [row], mocks: uploadFails("X media INIT failed: 503 busy") });
    assert.equal(r.row().status, "scheduled");
    assert.equal(r.row().scheduled_for, ago(10), "its time stays");
    assert.equal(r.row().last_error, rules.briefRetryMessage(attempt));
    assert.deepEqual(r.emails, []);
    row = { ...r.row() };
  }
  const last = await run({ posts: [row], mocks: uploadFails("X media INIT failed: 503 busy") });
  assert.equal(last.row().status, "failed");
  assert.equal(last.row().last_error, "X media INIT failed: 503 busy");
  assert.equal(last.emails[0][0], "failed");
});

test("TikTok: a clear 'too many posts this minute' is tried again; any other answer to that request isn't", async () => {
  const answer = (message) => run({ posts: [post({ provider: "tiktok" })], mocks: { "@/lib/tiktokUpload": { uploadSupabaseVideoToTikTok: async (a) => { a.onPublish(); throw new Error(message); } } } });
  const soon = await answer('TikTok upload init failed: 429 {"error":{"code":"rate_limit_exceeded"}}');
  assert.equal(soon.row().status, "scheduled");
  assert.equal(soon.row().last_error, rules.briefRetryMessage(1));
  assert.match((await answer("TikTok upload init failed: 503 429")).row().last_error, /may have been published/);
  assert.equal((await answer("TikTok upload init failed: 403 {}")).row().status, "failed");
});

test("a real refusal or a dead login is not tried again", async () => {
  for (const message of ["X media INIT failed: 400 too long", "X token refresh failed: 400 {}", "Video file is empty"]) {
    assert.equal((await run({ posts: [post()], mocks: uploadFails(message) })).row().status, "failed", message);
  }
});

test("once the publishing request went out, a lost answer is never followed by another try", async () => {
  const facebook = (act) => ({ "@/lib/facebookUpload": { uploadSupabaseVideoToFacebook: act } });
  const lost = await run({ posts: [post({ provider: "facebook" })], mocks: facebook(async (a) => { a.onPublish(); throw new Error("fetch failed"); }) });
  assert.equal(lost.row().status, "failed");
  assert.match(lost.row().last_error, /may have been published/);
  const before = await run({ posts: [post({ provider: "facebook" })], mocks: facebook(async () => { throw new Error("fetch failed"); }) });
  assert.equal(before.row().status, "scheduled");
  const text = await run({ posts: [post({ upload_id: null, post_type: "text", text_post_content: { body: "hi" } })],
    mocks: { "@/lib/xUpload": { postTextToX: async (a) => { a.onPublish(); throw new Error("X tweet post failed: 502 "); } } } });
  assert.match(text.row().last_error, /may have been published/);
});

test("a database read that fails is tried again and never blamed on the login", async () => {
  const r = await run({ posts: [post()], mocks: uploadFails("not reached"), edit: (d) => {
    const from = d.client.from;
    d.client.from = (t) => (t === "platform_accounts" ? new Proxy({}, { get: (_, p) => (p === "then" ? (ok) => ok({ data: null, error: { message: "JWT expired" } }) : function () { return this; }) }) : from(t));
  } });
  assert.equal(r.row().status, "scheduled");
  assert.deepEqual(r.emails, []);
});

test("the same while checking on an upload: it waits instead of asking for a reconnect", async () => {
  const r = await run({ posts: [processing({})], mocks: PLATFORMS.x({ video: ready }), edit: (d) => {
    const from = d.client.from;
    d.client.from = (t) => (t === "platform_accounts" ? new Proxy({}, { get: (_, p) => (p === "then" ? (ok) => ok({ data: null, error: { message: "JWT expired" } }) : function () { return this; }) }) : from(t));
  } });
  assert.equal(r.row().status, "ig_processing");
  assert.deepEqual(r.emails, []);
});

// ── Plans ────────────────────────────────────────────────────────────────────

test("a post of an ended plan fails with a message and is not sent; live plans and failed payments publish", async () => {
  const start = (sent) => PLATFORMS.x({ start: async (a) => { sent.push(a); return { mediaId: "m1" }; } });
  for (const [plan_status, published] of [["canceled", 0], ["inactive", 0], ["active", 1], ["trialing", 1], ["past_due", 1], [null, 1]]) {
    const sent = [];
    const r = await run({ posts: [post()], teams: [{ id: "t", plan_status }], mocks: start(sent) });
    assert.equal(sent.length, published, String(plan_status));
    if (published) continue;
    assert.equal(r.row().status, "failed");
    assert.equal(r.row().last_error, rules.PLAN_ENDED_MESSAGE);
    assert.deepEqual(r.emails.map(([k]) => k), ["failed"]);
    assert.equal(r.d.tables.uploads[0].storage_deleted, false);
    assert.equal(r.d.tables.scheduled_posts.length, 1);
  }
});

test("when the plan can't be read, the post goes out", async () => {
  const sent = [];
  const r = await run({ posts: [post()], teams: [{ id: "t", plan_status: "canceled" }],
    mocks: PLATFORMS.x({ start: async (a) => { sent.push(a); return { mediaId: "m1" }; } }),
    edit: (d) => {
      const from = d.client.from;
      d.client.from = (t) => { if (t === "teams") throw new Error("down"); return from(t); };
    } });
  assert.equal(sent.length, 1);
  assert.equal(r.row().status, "ig_processing");
});

// ── Several posts at once ────────────────────────────────────────────────────

/** Uploads that take a few turns of the event loop, and what ran at the same time. */
function meter() {
  const active = [];
  const seen = { most: 0, sameAccount: false, order: [] };
  const start = async (a) => {
    if (active.includes(a.platformAccountId)) seen.sameAccount = true;
    active.push(a.platformAccountId);
    seen.most = Math.max(seen.most, active.length);
    seen.order.push(a.platformAccountId);
    await new Promise((r) => setTimeout(r, 15));
    active.splice(active.indexOf(a.platformAccountId), 1);
    return { mediaId: `m-${seen.order.length}` };
  };
  return { seen, start };
}

test("three posts are sent at once, never two on the same account", async () => {
  const { seen, start } = meter();
  const posts = ["a1", "a1", "a1", "a2", "a3", "a4", "a2"].map((platform_account_id, i) => post({ id: `p${i}`, platform_account_id, scheduled_for: ago(20 - i) }));
  const r = await run({ posts, accounts: ["a1", "a2", "a3", "a4"].map((id) => account({ id })), mocks: PLATFORMS.x({ start }) });
  assert.ok(posts.every((p) => r.row(p.id).status === "ig_processing"));
  assert.equal(seen.most, 3);
  assert.equal(seen.sameAccount, false);
  assert.deepEqual(seen.order.slice(0, 4), ["a1", "a2", "a3", "a4"], "every account gets a turn before one gets its second");
});

test("a run claims at most 15 posts; the rest stay scheduled", async () => {
  const posts = Array.from({ length: 20 }, (_, i) => post({ id: `p${i}`, platform_account_id: `a${i}`, scheduled_for: ago(40 - i) }));
  const r = await run({ posts, accounts: posts.map((p) => account({ id: p.platform_account_id })), mocks: PLATFORMS.x({ start: async () => ({ mediaId: "m" }) }) });
  assert.deepEqual(posts.map((p) => r.row(p.id).status), posts.map((_, i) => (i < 15 ? "ig_processing" : "scheduled")));
});

test("Bluesky videos, which are held in memory, are sent one at a time", async () => {
  let active = 0;
  let most = 0;
  const bluesky = { "@/lib/blueskyUpload": { BLUESKY_DIRECT_UPLOAD_MAX_BYTES: 50_000_000, uploadToBluesky: async () => {
    most = Math.max(most, ++active);
    await new Promise((r) => setTimeout(r, 10));
    active--;
    return { uri: "at://1", accessJwt: "a", refreshJwt: "r" };
  } } };
  const posts = ["a1", "a2", "a3"].map((id) => post({ id, provider: "bluesky", platform_account_id: id }));
  const r = await run({ posts, accounts: ["a1", "a2", "a3"].map((id) => account({ id, provider: "bluesky" })), mocks: bluesky });
  assert.ok(posts.every((p) => r.row(p.id).status === "posted"));
  assert.equal(most, 1);
});

test("an account another run is sending on waits, but not for a run that can't be alive any more", async () => {
  const start = async () => ({ mediaId: "m" });
  const other = (min) => post({ id: "other", status: "posting", ig_container_created_at: ago(min) });
  const busy = await run({ posts: [other(2), post(), post({ id: "p2", platform_account_id: "a2" })], accounts: [account(), account({ id: "a2" })], mocks: PLATFORMS.x({ start }) });
  assert.equal(busy.row().status, "scheduled");
  assert.equal(busy.row().last_error, null);
  assert.equal(busy.row("p2").status, "ig_processing");
  const dead = await run({ posts: [other(7), post()], mocks: PLATFORMS.x({ start }) });
  assert.equal(dead.row().status, "ig_processing");
});

test("a debug video override needs a named post", async () => {
  const seen = [];
  const mocks = PLATFORMS.x({ start: async (a) => { seen.push(a); return { mediaId: "m" }; } });
  const r = await run({ posts: [post()], mocks, query: "&setUploadId=other" });
  assert.equal(r.row().upload_id, "up1");
});

// ── YouTube ──────────────────────────────────────────────────────────────────

const youtube = (answer) => ({ "@/lib/youtube": { getYouTubeOAuthClient: async () => ({}), getYouTubeApi: () => ({ videos: { list: async () => { if (answer instanceof Error) throw answer; return { data: { items: [answer] } }; } } }) } });

test("a backlog of unconfirmed YouTube uploads cannot hide recent uploads or other platforms", async () => {
  const backlog = Array.from({ length: 517 }, (_, i) => processing({
    id: `old-${String(i).padStart(3, "0")}`, provider: "youtube", ig_container_id: `yt-${i}`,
    ig_container_created_at: ago(200), last_error: rules.YOUTUBE_UNCONFIRMED,
  }));
  const check = async (now, otherCount = 1) => {
    const asked = [];
    const recent = processing({ id: "recent", provider: "youtube", ig_container_id: "new-video",
      ig_container_created_at: new Date(now - 60_000).toISOString() });
    const bluesky = Array.from({ length: otherCount }, (_, i) => processing({
      id: `other-${i}`, provider: "bluesky", platform_account_id: "a2", ig_container_id: `blue-${i}`,
      ig_container_created_at: new Date(now - 20 * 60_000).toISOString(),
    }));
    const r = await run({ posts: [...backlog, recent, ...bluesky], now, mocks: {
      "@/lib/youtube": {
        getYouTubeOAuthClient: async () => ({}),
        getYouTubeApi: () => ({ videos: { list: async ({ id }) => {
          asked.push(id[0]);
          return { data: { items: id[0] === "new-video" ? [{ status: { uploadStatus: "processed" } }] : [] } };
        } } }),
      },
      "@/lib/blueskyUpload": {
        checkBlueskyVideoJob: async id => { asked.push(id); return { status: "processing" }; },
      },
    } });
    assert.equal(r.row("recent").status, "posted");
    assert.equal(r.row("recent").platform_post_id, "new-video");
    assert.ok(backlog.every(({ id, ig_container_id }) => r.row(id).status === "ig_processing" && r.row(id).ig_container_id === ig_container_id));
    assert.equal(new Set(asked).size, asked.length, "each original is checked at most once");
    return asked;
  };
  assert.deepEqual(await check(NOW), ["new-video"], "regular minutes skip slow checks");
  const first = await check(FIFTH);
  const next = await check(FIFTH + 5 * 60_000);
  for (const asked of [first, next]) {
    assert.ok(asked.includes("blue-0"), "another platform's slow check still runs");
    assert.equal(asked.length, 16, "one recent plus the usual 15 slow checks");
  }
  assert.equal(new Set([...first, ...next].filter(id => id.startsWith("yt-"))).size, 28, "successive turns rotate");
  // At this fixed clock the 14-slot page starts at 504 of 517, wrapping by one.
  const wrapped = await check(FIFTH + 61 * 5 * 60_000);
  assert.ok(wrapped.includes("yt-516"), "the final upload beyond the old 500-row limit gets checked");
  assert.ok(wrapped.includes("yt-0"), "the rest of the page wraps around");
  assert.equal(wrapped.length, 16);
  const busy = await check(FIFTH, 20);
  assert.equal(busy.filter(id => id.startsWith("yt-")).length, 5, "a busy queue still rechecks overdue uploads");
  assert.equal(busy.filter(id => id.startsWith("blue-")).length, 10);
  assert.equal(busy.length, 16);
});

test("a regular YouTube video is posted only once YouTube accepts it", async () => {
  const first = await run({ posts: [post({ provider: "youtube" })] });
  assert.equal(first.row().status, "ig_processing");
  assert.equal(first.row().ig_container_id, "yt-1");
  assert.deepEqual(first.emails, []);
  const video = { provider: "youtube", ig_container_id: "yt-1" };
  assert.equal((await run({ posts: [processing(video)], mocks: youtube({ status: { uploadStatus: "uploaded" } }) })).row().status, "ig_processing");
  const accepted = await run({ posts: [processing(video)], mocks: youtube({ status: { uploadStatus: "processed" } }) });
  assert.equal(accepted.row().status, "posted");
  assert.equal(accepted.row().platform_post_id, "yt-1");
  const rejected = await run({ posts: [processing(video)], mocks: youtube({ status: { uploadStatus: "rejected", rejectionReason: "length" } }) });
  assert.equal(rejected.row().status, "failed");
  assert.equal(rejected.row().last_error, "YouTube processing failed: length");
});

test("while YouTube's daily allowance is used up, uploads keep their original id while confirmation is unavailable", async () => {
  const limit = youtube(new Error("The request cannot be completed because you have exceeded your quota."));
  const at = (min) => run({ posts: [processing({ provider: "youtube", ig_container_created_at: ago(min) })], mocks: limit, now: FIFTH });
  assert.equal((await at(5 * 60)).row().status, "ig_processing");
  const over = await at(27 * 60);
  assert.equal(over.row().status, "ig_processing");
  assert.equal(over.row().last_error, rules.YOUTUBE_UNCONFIRMED);
});
