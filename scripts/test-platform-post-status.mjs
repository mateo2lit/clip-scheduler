// Run: node --test scripts/test-platform-post-status.mjs
// What the uploaders tell the worker about a post the platform already has: an answer that says
// nothing about the post must never read as "failed". Real libraries, fake network.
import test from "node:test";
import assert from "node:assert/strict";
import { loadTs } from "./harness.mjs";
import { fakeSupabase } from "./fakeSupabase.mjs";

const plain = (o) => JSON.parse(JSON.stringify(o));
const noDb = { mocks: { "./supabaseAdmin": { supabaseAdmin: {} } } };
const reply = (status, body) => async () => new Response(typeof body === "string" ? body : JSON.stringify(body), { status });

test("TikTok: published with its public id, read without rounding", async () => {
  const lib = loadTs("src/lib/tiktokUpload.ts", { ...noDb, fetch: reply(200, '{"data":{"status":"PUBLISH_COMPLETE","publicaly_available_post_id":[7441234567890123457]},"error":{"code":"ok"}}') });
  assert.deepEqual(plain(await lib.checkTikTokPublishStatus("p", "t")), { status: "posted", postId: "7441234567890123457" });
});

test("TikTok: published before its review is done has no public id yet", async () => {
  const lib = loadTs("src/lib/tiktokUpload.ts", { ...noDb, fetch: reply(200, { data: { status: "PUBLISH_COMPLETE", publicaly_available_post_id: [] } }) });
  assert.deepEqual(plain(await lib.checkTikTokPublishStatus("p", "t")), { status: "posted" });
});

test("TikTok: outages and rate limits are 'processing'; an unknown upload is a failure", async () => {
  for (const [status, body] of [[503, "<html>"], [429, { error: { code: "rate_limit_exceeded" } }], [401, { error: { code: "access_token_invalid" } }]]) {
    const lib = loadTs("src/lib/tiktokUpload.ts", { ...noDb, fetch: reply(status, body) });
    assert.equal((await lib.checkTikTokPublishStatus("p", "t")).status, "processing", String(status));
  }
  const lib = loadTs("src/lib/tiktokUpload.ts", { ...noDb, fetch: reply(400, { error: { code: "invalid_publish_id" } }) });
  assert.equal((await lib.checkTikTokPublishStatus("p", "t")).status, "failed");
});

/** Instagram: answers the status check, then the publish call, then the permalink. */
function instagram({ status = [200, { status_code: "FINISHED" }], publish }) {
  const urls = [];
  const lib = loadTs("src/lib/instagramUpload.ts", {
    ...noDb,
    fetch: async (url) => {
      urls.push(String(url));
      const pick = String(url).includes("status_code") ? status : String(url).endsWith("/media_publish") ? publish : [200, { permalink: "https://ig.test/p" }];
      if (pick instanceof Error) throw pick;
      return new Response(JSON.stringify(pick[1]), { status: pick[0] });
    },
  });
  return { urls, run: (over = {}) => lib.checkAndPublishInstagramContainer({ containerId: "c1", igUserId: "ig", accessToken: "t", ...over }) };
}

test("Instagram: a temporary error on the check or the publish call is not a failure", async () => {
  assert.equal((await instagram({ status: [500, {}] }).run()).status, "processing");
  assert.equal((await instagram({ status: [400, { error: { code: 4 } }] }).run()).status, "processing");
  assert.equal((await instagram({ publish: [500, {}] }).run()).status, "processing");
  assert.equal((await instagram({ publish: new Error("fetch failed") }).run()).status, "processing");
  assert.equal((await instagram({ publish: [400, { error: { code: 9007 } }] }).run()).status, "processing");
});

test("Instagram: published without an id is still published", async () => {
  assert.deepEqual(plain(await instagram({ publish: [200, {}] }).run()), { status: "posted" });
});

test("Instagram: a refused publish is an error the same container can be checked for again", async () => {
  const r = await instagram({ publish: [400, { error: { code: 25, message: "restricted" } }] }).run();
  assert.equal(r.status, "error");
  assert.equal(r.rejected, undefined);
});

test("Instagram: nothing is published when another run has taken the post", async () => {
  const ig = instagram({ publish: [200, { id: "m1" }] });
  assert.equal((await ig.run({ beforePublish: async () => false })).status, "processing");
  assert.ok(!ig.urls.some((u) => u.endsWith("/media_publish")));
});

test("Instagram first comment: posted under the media; a refusal is reported, never thrown", async () => {
  let sent;
  const ok = loadTs("src/lib/instagramUpload.ts", { ...noDb, fetch: async (url, init) => { sent = { url: String(url), body: init.body }; return Response.json({ id: "k" }); } });
  assert.equal(await ok.postInstagramFirstComment({ mediaId: "m1", accessToken: "t", text: "#tags" }), true);
  assert.match(sent.url, /\/m1\/comments$/);
  assert.equal(sent.body.get("message"), "#tags");
  const no = loadTs("src/lib/instagramUpload.ts", { ...noDb, fetch: reply(400, { error: { code: 10 } }) });
  assert.equal(await no.postInstagramFirstComment({ mediaId: "m1", accessToken: "t", text: "x" }), false);
});

test("YouTube: the shared daily limit and a channel's own limit are told apart, without HTML", async () => {
  const upload = async (error) => {
    const lib = loadTs("src/lib/youtubeUpload.ts", {
      mocks: {
        "node:stream": { Readable: { fromWeb: () => ({}) } },
        "./supabaseAdmin": { supabaseAdmin: { from: () => ({ update: () => ({ eq: async () => ({ error: null }) }) }), storage: { from: () => ({ createSignedUrl: async () => ({ data: { signedUrl: "https://s.test/v" } }) }) } } },
        "./youtube": { getYouTubeOAuthClient: async () => ({}), readOAuthTokens: () => ({}), getYouTubeApi: () => ({ videos: { insert: async () => { throw error; } } }) },
      },
      fetch: async () => new Response("video"),
    });
    return lib.uploadSupabaseVideoToYouTube({ platformAccountId: "a", refreshToken: "r", bucket: "b", storagePath: "p", title: "T", privacyStatus: "private" }).then(() => null, (e) => e.message);
  };
  const quota = Object.assign(new Error('The request cannot be completed because you have exceeded your <a href="/x">quota</a>.'), { errors: [{ reason: "quotaExceeded" }] });
  assert.equal(await upload(quota), "YouTube quotaExceeded: the daily upload limit was reached");
  assert.match(await upload(Object.assign(new Error("limit"), { errors: [{ reason: "uploadLimitExceeded" }] })), /this channel has reached its own/);
  assert.equal(await upload(new Error("invalid <b>title</b>")), "invalid title");
});

// ── Platforms that don't answer ──────────────────────────────────────────────

test("YouTube: the thumbnail request itself has a time limit", async () => {
  const lib = loadTs("src/lib/youtubeUpload.ts", {
    mocks: { "node:stream": { Readable: { fromWeb: () => ({}) } }, "./youtube": {},
      "./supabaseAdmin": { supabaseAdmin: { storage: { from: () => ({ createSignedUrl: async () => ({ data: { signedUrl: "https://s.test/t" } }) }) } } } },
    fetch: async () => new Response("picture"),
  });
  const options = [];
  await lib.setYouTubeThumbnail({ thumbnails: { set: async (_, o) => { options.push(o.timeout); } } }, "v", "b", "t.jpg");
  assert.deepEqual(options, [15_000]);
});

test("a question about an upload gives up after a while; a request that publishes never does", async () => {
  const realSignal = globalThis.AbortSignal;
  const limits = [];
  globalThis.AbortSignal = { timeout: (ms) => { limits.push(ms); return realSignal.timeout(20); } };
  const requests = [];
  // Never answers by itself: only an abort ends the wait.
  const silent = (url, init = {}) => new Promise((_, reject) => {
    requests.push([String(url), init.signal]);
    init.signal?.addEventListener("abort", () => reject(init.signal.reason));
  });
  try {
    const db = { mocks: { "./supabaseAdmin": { supabaseAdmin: {} }, "./freshAccountToken": { freshAccountToken: async () => "tok" }, "./videoRemux": {} }, fetch: silent };
    const lib = (name) => loadTs(`src/lib/${name}Upload.ts`, db);
    const questions = [
      () => lib("tiktok").checkTikTokPublishStatus("p", "t"),
      () => lib("instagram").checkAndPublishInstagramContainer({ containerId: "c", igUserId: "i", accessToken: "t" }),
      () => lib("x").checkXVideo({ platformAccountId: "a", refreshToken: "r", mediaId: "m" }),
      () => lib("pinterest").checkPinterestVideo("m", "t"),
      () => lib("bluesky").checkBlueskyVideoJob("j"),
    ];
    for (const ask of questions) await assert.rejects(ask(), { name: "TimeoutError" });
    assert.deepEqual(limits, [15_000, 15_000, 15_000, 15_000, 15_000]);

    // After publishing: extras that may fail, so they may not hold anything up either.
    assert.equal(await lib("instagram").postInstagramFirstComment({ mediaId: "m", accessToken: "t", text: "x" }), false);
    const yt = loadTs("src/lib/youtubeUpload.ts", { ...db, mocks: { ...db.mocks, "./youtube": {}, "node:stream": { Readable: { fromWeb: () => ({}) } },
      "./supabaseAdmin": { supabaseAdmin: { storage: { from: () => ({ createSignedUrl: async () => ({ data: { signedUrl: "https://s.test/t" } }) }) } } } } });
    await yt.setYouTubeThumbnail({ thumbnails: { set: async () => assert.fail("no picture to send") } }, "v", "b", "t.jpg");
    assert.deepEqual(limits.slice(5), [15_000, 15_000]);

    requests.length = 0;
    lib("x").createXVideoPost({ platformAccountId: "a", refreshToken: "r", mediaId: "m", text: "t" });
    lib("pinterest").createPinterestPin({ accessToken: "t", mediaId: "m", title: "t", boardId: "b" });
    await new Promise((r) => setTimeout(r, 10));
    assert.deepEqual(requests.map(([url]) => url).sort(), ["https://api.pinterest.com/v5/pins", "https://api.x.com/2/tweets"]);
    assert.ok(requests.every(([, signal]) => signal === undefined), "no limit on either");
  } finally {
    globalThis.AbortSignal = realSignal;
  }
});

// ── Renewed logins ───────────────────────────────────────────────────────────

const accountRow = { id: "a1", provider: "x", team_id: "t", user_id: "owner", access_token: "old", refresh_token: "r1", expiry: "2020-01-01T00:00:00Z" };

test("X: a login renewed while posting is saved on the account, whoever scheduled the post", async () => {
  const d = fakeSupabase({ platform_accounts: [accountRow] });
  const lib = loadTs("src/lib/xUpload.ts", {
    mocks: { "./supabaseAdmin": { supabaseAdmin: d.client } },
    env: { X_CLIENT_ID: "id", X_CLIENT_SECRET: "test" },
    fetch: async (url) => String(url).includes("oauth2/token")
      ? Response.json({ access_token: "new", refresh_token: "r2", expires_in: 7200 })
      : Response.json({ data: { id: "tweet1" } }),
  });
  const out = await lib.postTextToX({ platformAccountId: "a1", refreshToken: "r1", accessToken: "old", expiresAt: accountRow.expiry, text: "hi" });
  assert.equal(out.tweetId, "tweet1");
  assert.equal(d.tables.platform_accounts[0].refresh_token, "r2");
  assert.equal(d.tables.platform_accounts[0].access_token, "new");
});

test("TikTok: the renewed login is saved, and an empty caption is left out", async () => {
  const d = fakeSupabase({ platform_accounts: [{ ...accountRow, provider: "tiktok" }] });
  let init;
  const lib = loadTs("src/lib/tiktokUpload.ts", {
    mocks: { "./supabaseAdmin": { supabaseAdmin: d.client } },
    env: { TIKTOK_CLIENT_KEY: "k", TIKTOK_CLIENT_SECRET: "test", SITE_URL: "https://clipdash.test", TIKTOK_PROXY_SECRET: "test" },
    fetch: async (url, o) => {
      if (String(url).includes("oauth/token")) return Response.json({ access_token: "new", refresh_token: "r2", expires_in: 86400 });
      init = JSON.parse(o.body);
      return Response.json({ data: { publish_id: "pub" }, error: { code: "ok" } });
    },
  });
  await lib.uploadSupabaseVideoToTikTok({ platformAccountId: "a1", refreshToken: "r1", accessToken: "old", expiresAt: accountRow.expiry, bucket: "clips", storagePath: "t/v.mp4", title: "" });
  assert.equal(d.tables.platform_accounts[0].refresh_token, "r2");
  assert.ok(!("title" in init.post_info));
});

test("Bluesky: links and hashtags in a video caption are clickable, and an over-long one is shortened", async () => {
  let record;
  const lib = loadTs("src/lib/blueskyUpload.ts", {
    mocks: { "./supabaseAdmin": { supabaseAdmin: {} }, "./videoRemux": {} },
    fetch: async (url, o) => {
      const u = String(url);
      if (u.includes("plc.directory")) return Response.json({ service: [{ id: "#atproto_pds", type: "AtprotoPersonalDataServer", serviceEndpoint: "https://pds.test" }] });
      if (u.includes("refreshSession")) return Response.json({ accessJwt: "a2", refreshJwt: "r2" });
      record = JSON.parse(o.body).record;
      return Response.json({ uri: "at://x/app.bsky.feed.post/1", cid: "c" });
    },
  });
  const publish = (caption) => lib.publishBlueskyVideoPost({ did: "did:plc:me", accessJwt: "a", refreshJwt: "r", blob: {}, caption });
  await publish("é see https://a.test/p#top. #fyp");
  const parts = record.facets.map((f) => [Buffer.from(record.text).subarray(f.index.byteStart, f.index.byteEnd).toString(), f.features[0].$type.split("#")[1]]);
  assert.deepEqual(plain(parts), [["https://a.test/p#top", "link"], ["#fyp", "tag"]]);
  await publish("word ".repeat(100));
  assert.ok(record.text.endsWith("…") && record.text.length <= 300);
});
