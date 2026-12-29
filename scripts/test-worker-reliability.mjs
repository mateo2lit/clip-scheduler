// Run: node --test scripts/test-worker-reliability.mjs
// The posting worker against an in-memory database that follows SQL's NULL rules: which due posts
// it picks up, and that a post a platform already holds is never failed by a passing error or
// published twice.
import test from "node:test";
import assert from "node:assert/strict";
import { loadWorker, fixedDate, UPLOAD_COLUMNS } from "./harness.mjs";
import { fakeSupabase } from "./fakeSupabase.mjs";
import { ACCOUNT_REMOVED_MESSAGE, DAILY_LIMIT_MOVED_MESSAGE, nextPacificMidnight, stillProcessingMessage } from "../src/lib/postingRules.ts";

const NOW = Date.parse("2026-12-25T18:01:00Z"); // not a fifth minute
const ago = (min) => new Date(NOW - min * 60_000).toISOString();

const post = (over = {}) => ({ id: "p1", user_id: "u", team_id: "t", upload_id: "up1", provider: "youtube", status: "scheduled",
  platform_account_id: "a1", title: "T", description: "D", group_id: null, youtube_settings: {}, privacy_status: "private",
  scheduled_for: ago(10), last_error: null, ig_container_id: null, ig_container_created_at: null, ...over });
const processing = (over) => post({ status: "ig_processing", ig_container_id: "c1", ig_container_created_at: ago(3), ...over });
const account = (over = {}) => ({ id: "a1", provider: "youtube", team_id: "t", user_id: "owner", refresh_token: "r", access_token: "a",
  expiry: "2099-01-01T00:00:00Z", platform_user_id: "did:plc:x", ig_user_id: "ig", page_id: null, page_access_token: null, ...over });
const upload = (over = {}) => ({ id: "up1", team_id: "t", user_id: "u", bucket: "clips", file_path: "t/x.mp4", file_size: 10, render_status: null, storage_deleted: false, ...over });

async function run({ posts, accounts = [account()], uploads = [upload()], mocks = {}, query = "", now = NOW, edit, env = {} }) {
  const d = fakeSupabase({ scheduled_posts: posts, uploads, platform_accounts: accounts, notification_preferences: [] },
    { users: { u: { id: "u", email: "u@example.test" } }, columns: { uploads: UPLOAD_COLUMNS } });
  const emails = [];
  const mail = (kind) => async (...a) => { emails.push([kind, ...a]); return true; };
  edit?.(d);
  const w = await loadWorker(d.client, {
    "@/lib/email": { sendPostSuccessEmail: mail("posted"), sendPostFailedEmail: mail("failed"), sendReconnectEmail: mail("reconnect"), sendGroupSummaryEmail: mail("group") },
    ...mocks,
  }, { Date: fixedDate(now), env });
  const res = await w.exports.GET(new Request(`https://clipdash.test/api/worker/run-scheduled?token=s${query}`));
  return { d, emails, calls: w.calls, body: await res.json(), row: (id = "p1") => d.tables.scheduled_posts.find((r) => r.id === id) };
}

const textPost = (over) => post({ id: "text", provider: "x", upload_id: null, post_type: "text", text_post_content: { body: "hi" }, ...over });
const xMock = (sent) => ({ "@/lib/xUpload": { postTextToX: async (a) => (sent.push(a), { tweetId: "1" }) } });

test("a text post goes out while another team's clip is rendering; the clip's own post waits", async () => {
  const sent = [];
  const r = await run({
    posts: [textPost(), post({ id: "clip", upload_id: "busy" })],
    accounts: [account({ provider: "x" })],
    uploads: [upload({ id: "busy", render_status: "rendering", render_started_at: ago(2) })],
    mocks: xMock(sent),
  });
  assert.equal(sent.length, 1);
  assert.equal(r.row("text").status, "posted");
  assert.equal(r.row("clip").status, "scheduled");
});

test("a render past its time limit, or with no start time, fails its post with a message instead of waiting forever", async () => {
  for (const render_started_at of [ago(21), null]) {
    const r = await run({ posts: [post()], uploads: [upload({ render_status: "rendering", render_started_at })] });
    assert.equal(r.row().status, "failed", String(render_started_at));
    assert.match(r.row().last_error, /Captions couldn't be added/);
    assert.equal(r.emails[0][0], "failed");
  }
});

test("a post whose account was disconnected never uses the team's other account", async () => {
  const r = await run({ posts: [post({ platform_account_id: null })], accounts: [account({ id: "other" })] });
  assert.equal(r.calls.youtube.length, 0);
  assert.equal(r.row().last_error, ACCOUNT_REMOVED_MESSAGE);
});

test("a video of another team is not published", async () => {
  const r = await run({ posts: [post()], uploads: [upload({ team_id: "t2", user_id: "u9" })] });
  assert.equal(r.calls.youtube.length, 0);
  assert.match(r.row().last_error, /video belongs to a different team/);
});

test("the claim uses the post as it is now: a later edit goes out, a moved post doesn't", async () => {
  let d;
  // The first post's upload takes a while; the user edits the other two meanwhile.
  const slow = { "@/lib/youtubeUpload": { CATEGORY_IDS: {}, uploadSupabaseVideoToYouTube: async (a) => {
    sent.push(a.title);
    Object.assign(d.tables.scheduled_posts.find((r) => r.id === "p2"), { title: "Edited" });
    Object.assign(d.tables.scheduled_posts.find((r) => r.id === "p3"), { scheduled_for: ago(-60) });
    return { youtubeVideoId: "v" };
  } } };
  const sent = [];
  const r = await run({ posts: [post(), post({ id: "p2", scheduled_for: ago(9) }), post({ id: "p3", scheduled_for: ago(8) })], mocks: slow, edit: (x) => { d = x; } });
  assert.deepEqual(sent, ["T", "Edited"]);
  assert.equal(r.row("p3").status, "scheduled");
});

test("the source file is only marked deleted when Storage deleted it", async () => {
  const facebook = { "@/lib/facebookUpload": { uploadSupabaseVideoToFacebook: async () => ({ facebookVideoId: "fb1" }) } };
  const r = await run({ posts: [post({ provider: "facebook" })], accounts: [account({ provider: "facebook", page_id: "pg", page_access_token: "pt" })], mocks: facebook, edit: (d) => {
    const from = d.client.storage.from;
    d.client.storage.from = (b) => ({ ...from(b), remove: async () => ({ data: null, error: { message: "down" } }) });
  } });
  assert.equal(r.row().status, "posted");
  assert.equal(r.d.tables.uploads[0].storage_deleted, false);
});

test("the file of a post that finishes processing is deleted once it is posted", async () => {
  const done = { processingDetails: { processingStatus: "succeeded" }, status: {} };
  const r = await run({ posts: [processing()], mocks: youtube(done), env: { NIGHTLY_FILE_CLEANUP: "on" } });
  assert.equal(r.row().status, "posted");
  assert.deepEqual(r.d.storage.removed, ["clips/t/x.mp4"]);
  assert.equal(r.d.tables.uploads[0].storage_deleted, true);
});

test("a post that goes out takes back the reconnect notice on its own account only", async () => {
  const told = { last_reconnect_email_at: ago(5000) };
  const done = { processingDetails: { processingStatus: "succeeded" }, status: {} };
  for (const [start, provider, mocks] of [[textPost(), "x", xMock([])], [processing(), "youtube", youtube(done)]]) {
    const r = await run({ posts: [start], accounts: [account({ provider, ...told }), account({ id: "a2", provider, ...told })], mocks });
    assert.equal(r.d.tables.scheduled_posts[0].status, "posted");
    assert.equal(r.d.tables.platform_accounts[0].last_reconnect_email_at, null);
    assert.equal(r.d.tables.platform_accounts[1].last_reconnect_email_at, told.last_reconnect_email_at);
  }
});

test("a second post failing on the same dead login is still reported, as a failed post", async () => {
  const dead = { "@/lib/youtubeUpload": { CATEGORY_IDS: {}, uploadSupabaseVideoToYouTube: async () => { throw new Error("invalid_grant"); } } };
  const r = await run({ posts: [post(), post({ id: "p2", scheduled_for: ago(9) })], accounts: [account({ last_reconnect_email_at: null })], mocks: dead });
  assert.deepEqual(r.emails.map(([kind]) => kind), ["reconnect", "failed"]);
});

test("when saving 'processing' fails, the parked row keeps the upload's id for Retry", async () => {
  const r = await run({ posts: [post({ provider: "tiktok" })], accounts: [account({ provider: "tiktok" })],
    mocks: { "@/lib/tiktokUpload": { uploadSupabaseVideoToTikTok: async () => ({ publishId: "pub1" }) } },
    edit: (d) => {
      const from = d.client.from;
      d.client.from = (t) => { const q = from(t); return new Proxy(q, { get: (o, p) => p === "update"
        ? (patch) => patch.status === "ig_processing"
          ? { eq: () => ({ neq: () => ({ select: async () => ({ data: null, error: { message: "down" } }) }) }) }
          : o.update(patch)
        : o[p] }); };
    } });
  assert.equal(r.row().status, "posting");
  assert.equal(r.row().ig_container_id, "pub1");
  assert.match(r.row().last_error, /may have been published/);
});

// ── Posts the platform already holds ─────────────────────────────────────────

const youtube = (item, onThumb) => ({
  "@/lib/youtube": {
    getYouTubeOAuthClient: async () => ({}),
    getYouTubeApi: () => ({ videos: { list: async () => { if (item instanceof Error) throw item; return { data: { items: item ? [item] : [] } }; } } }),
  },
  "@/lib/youtubeUpload": { CATEGORY_IDS: {}, setYouTubeThumbnail: async (...a) => { onThumb?.(a.slice(1)); } },
});
const busy = { processingDetails: { processingStatus: "processing" }, status: { uploadStatus: "uploaded" } };

test("YouTube: an error while checking changes nothing; the next run asks again", async () => {
  for (const at of [3, 60]) {
    const r = await run({ posts: [processing({ ig_container_created_at: ago(at) })], mocks: youtube(new Error("quota")), now: NOW + 4 * 60_000 });
    assert.equal(r.row().status, "ig_processing");
    assert.equal(r.emails.length, 0);
  }
});

test("YouTube: a Short still processing after 20 minutes is not failed; after two hours it remains unconfirmed until accepted", async () => {
  const fifth = NOW + 4 * 60_000;
  assert.equal((await run({ posts: [processing({ ig_container_created_at: ago(20) })], mocks: youtube(busy), now: fifth })).row().status, "ig_processing");
  const r = await run({ posts: [processing({ ig_container_created_at: ago(130) })], mocks: youtube(busy), now: fifth });
  assert.equal(r.row().status, "ig_processing");
  assert.match(r.row().last_error, /keep checking/);
  assert.equal(r.row().ig_container_id, "c1");
  assert.equal(r.emails.length, 0);
  const later = await run({ posts: [r.row()], mocks: youtube({status:{uploadStatus:"processed"}}), now: fifth + 5 * 60_000 });
  assert.equal(later.row().status, "posted");
  assert.equal(later.row().platform_post_id, "c1");
  assert.equal(later.row().last_error, null);
  assert.equal(later.calls.youtube.length,0);
});

test("YouTube: a rejected video fails with the reason, and Retry may send it again", async () => {
  const r = await run({ posts: [processing()], mocks: youtube({ status: { uploadStatus: "rejected", rejectionReason: "duplicate" } }) });
  assert.equal(r.row().status, "failed");
  assert.equal(r.row().last_error, "YouTube processing failed: duplicate");
  assert.equal(r.row().ig_container_id, null);
  const deleted = await run({ posts: [processing()], mocks: youtube({ status: { uploadStatus: "deleted" } }) });
  assert.equal(deleted.row().last_error, "YouTube processing failed: deleted");
});

test("YouTube: removed access asks for a reconnect and keeps the upload for a later check", async () => {
  const r = await run({ posts: [processing()], mocks: youtube(new Error("invalid_grant")) });
  assert.equal(r.row().status, "failed");
  assert.equal(r.row().ig_container_id, "c1");
  assert.equal(r.emails[0][0], "reconnect");
  const due = await run({ posts: [post()], mocks: { "@/lib/youtubeUpload": { CATEGORY_IDS: {}, uploadSupabaseVideoToYouTube: async () => { throw new Error("invalid_grant"); } } } });
  assert.equal(due.emails[0][0], "reconnect");
});

test("YouTube: a Short's thumbnail is set once processing is done, not at upload", async () => {
  const thumbs = [];
  const done = { processingDetails: { processingStatus: "succeeded" }, status: {} };
  await run({ posts: [processing({ thumbnail_path: "t/th.jpg", youtube_settings: { is_short: true } })], mocks: youtube(done, (a) => thumbs.push(a)) });
  assert.deepEqual(thumbs, [["c1", "clips", "t/th.jpg"]]);
  await run({ posts: [processing({ thumbnail_path: "t/th.jpg" })], mocks: youtube(done, (a) => thumbs.push(a)) });
  assert.equal(thumbs.length, 1, "a regular video already has it");
  const r = await run({ posts: [post({ thumbnail_path: "t/th.jpg", youtube_settings: { is_short: true } })] });
  assert.equal(r.calls.youtube[0].thumbnailPath, undefined);
  assert.equal(r.row().status, "ig_processing");
  const regular = await run({ posts: [post({ thumbnail_path: "t/th.jpg" })] });
  assert.equal(regular.calls.youtube[0].thumbnailPath, "t/th.jpg");
});

test("YouTube's shared daily limit: the post moves to after the reset once, then fails clearly", async () => {
  const limited = { "@/lib/youtubeUpload": { CATEGORY_IDS: {}, uploadSupabaseVideoToYouTube: async () => { throw new Error("YouTube quotaExceeded: the daily upload limit was reached"); } } };
  const first = await run({ posts: [post()], mocks: limited });
  assert.equal(first.row().status, "scheduled");
  assert.equal(first.row().last_error, DAILY_LIMIT_MOVED_MESSAGE);
  const wait = Date.parse(first.row().scheduled_for) - nextPacificMidnight(NOW);
  assert.ok(wait >= 5 * 60_000 && wait <= 60 * 60_000);
  const second = await run({ posts: [post({ last_error: DAILY_LIMIT_MOVED_MESSAGE })], mocks: limited });
  assert.equal(second.row().status, "failed");
  assert.match(second.row().last_error, /daily upload limit was reached again/);
});

const tiktok = (result) => ({ "@/lib/tiktokUpload": { checkTikTokPublishStatus: async () => { if (result instanceof Error) throw result; return result; } } });
const ttAccount = [account({ provider: "tiktok" })];

test("TikTok: the public video id is saved when TikTok gives one, its upload id until then", async () => {
  const withId = await run({ posts: [processing({ provider: "tiktok" })], accounts: ttAccount, mocks: tiktok({ status: "posted", postId: "744" }) });
  assert.equal(withId.row().platform_post_id, "744");
  const without = await run({ posts: [processing({ provider: "tiktok" })], accounts: ttAccount, mocks: tiktok({ status: "posted" }) });
  assert.equal(without.row().platform_post_id, "c1");
});

test("TikTok: a public post still without its id gets it on a later run", async () => {
  const waiting = post({ provider: "tiktok", status: "posted", posted_at: ago(30), platform_post_id: "v_pub~1", tiktok_settings: { privacy_level: "PUBLIC_TO_EVERYONE" } });
  const r = await run({ posts: [waiting], accounts: ttAccount, mocks: tiktok({ status: "posted", postId: "744" }), now: NOW + 4 * 60_000 });
  assert.equal(r.row().platform_post_id, "744");
  assert.equal(r.row().status, "posted");
});

test("TikTok: a lost connection or a slow publish isn't a failure; two hours is, and Retry can check again", async () => {
  assert.equal((await run({ posts: [processing({ provider: "tiktok" })], accounts: ttAccount, mocks: tiktok(new Error("fetch failed")) })).row().status, "ig_processing");
  const late = await run({ posts: [processing({ provider: "tiktok", ig_container_created_at: ago(130) })], accounts: ttAccount, mocks: tiktok({ status: "processing" }), now: NOW + 4 * 60_000 });
  assert.equal(late.row().status, "failed");
  assert.equal(late.row().last_error, stillProcessingMessage("tiktok"));
  assert.equal(late.row().ig_container_id, "c1");
});

const igAccount = [account({ provider: "instagram" })];
const ig = (fn, comments = []) => ({ "@/lib/instagramUpload": { checkAndPublishInstagramContainer: fn, postInstagramFirstComment: async (a) => { comments.push(a); return false; } } });

test("Instagram: the row is taken before publishing, and goes back to processing when the answer is lost", async () => {
  let during;
  let d;
  const start = ago(3);
  const r = await run({
    posts: [processing({ provider: "instagram", ig_container_created_at: start })], accounts: igAccount, edit: (x) => { d = x; },
    mocks: ig(async ({ beforePublish }) => { await beforePublish(); during = d.tables.scheduled_posts[0].status; return { status: "processing" }; }),
  });
  assert.equal(during, "posting");
  assert.equal(r.row().status, "ig_processing");
  assert.equal(r.row().ig_container_created_at, start);
  assert.equal(r.row().last_error, null);
});

test("Instagram: a run that lost the row to another one neither fails nor overwrites it", async () => {
  let d;
  for (const result of [{ status: "posted" }, { status: "error", error: "already published" }]) {
    const r = await run({
      posts: [processing({ provider: "instagram" })], accounts: igAccount, edit: (x) => { d = x; },
      mocks: ig(async () => { d.tables.scheduled_posts[0].status = "posting"; return result; }),
    });
    assert.equal(r.row().status, "posting");
    assert.equal(r.emails.length, 0);
  }
});

test("Instagram: the first comment is posted after a Reel, not a Story, and its failure changes nothing", async () => {
  for (const [ig_type, expected] of [["reel", 1], ["story", 0]]) {
    const comments = [];
    const r = await run({
      posts: [processing({ provider: "instagram", instagram_settings: { ig_type, first_comment: " #tags " } })], accounts: igAccount,
      mocks: ig(async () => ({ status: "posted", instagramMediaId: "m1", permalink: "https://ig.test/p" }), comments),
    });
    assert.equal(r.row().status, "posted");
    assert.equal(comments.length, expected, ig_type);
    if (expected) assert.equal(comments[0].text, "#tags");
  }
});

const bluesky = (publish) => ({ "@/lib/blueskyUpload": { checkBlueskyVideoJob: async () => ({ status: "done", blob: {} }), publishBlueskyVideoPost: publish } });

test("Bluesky: two overlapping runs publish once", async () => {
  // The second run starts, and finishes, while the first is still asking about the video.
  let d;
  const published = [];
  const publish = (uri) => async (a) => { a.onPublish(); published.push(uri); return { uri, accessJwt: "a", refreshJwt: "r" }; };
  const second = async () => {
    const w = await loadWorker(d.client, bluesky(publish("at://2")), { Date: fixedDate(NOW) });
    await w.exports.GET(new Request("https://clipdash.test/api/worker/run-scheduled?token=s"));
  };
  const mocks = bluesky(publish("at://1"));
  mocks["@/lib/blueskyUpload"].checkBlueskyVideoJob = async () => { await second(); return { status: "done", blob: {} }; };
  const r = await run({ posts: [processing({ provider: "bluesky" })], accounts: [account({ provider: "bluesky" })], edit: (x) => { d = x; }, mocks });
  assert.deepEqual(published, ["at://2"]);
  assert.equal(r.row().status, "posted");
  assert.equal(r.row().platform_post_id, "at://2");
});

test("Bluesky: a problem before the post was sent waits for the next run; a renewed login is kept", async () => {
  const start = ago(3);
  const r = await run({ posts: [processing({ provider: "bluesky", ig_container_created_at: start })], accounts: [account({ provider: "bluesky" })],
    mocks: bluesky(async (a) => { await a.onSession({ accessJwt: "a2", refreshJwt: "r2" }); throw new Error("fetch failed"); }) });
  assert.equal(r.row().status, "ig_processing");
  assert.equal(r.row().ig_container_created_at, start);
  assert.deepEqual([r.d.tables.platform_accounts[0].access_token, r.d.tables.platform_accounts[0].refresh_token], ["a2", "r2"]);
});

test("Bluesky: when the answer to publishing is lost, the user is told to check before retrying", async () => {
  const r = await run({ posts: [processing({ provider: "bluesky" })], accounts: [account({ provider: "bluesky" })], mocks: bluesky(async (a) => { a.onPublish(); throw new Error("fetch failed"); }) });
  assert.equal(r.row().status, "failed");
  assert.match(r.row().last_error, /may have been published/);
  const refused = await run({ posts: [processing({ provider: "bluesky" })], accounts: [account({ provider: "bluesky" })], mocks: bluesky(async (a) => { a.onPublish(); throw new Error("Bluesky post creation failed: 400 BlobNotFound"); }) });
  assert.equal(refused.row().last_error, "Bluesky post creation failed: 400 BlobNotFound");
  assert.equal(refused.row().ig_container_id, null, "Retry uploads it again");
});

test("a processing post whose account was disconnected fails without touching another account", async () => {
  for (const provider of ["youtube", "tiktok", "instagram", "bluesky"]) {
    const r = await run({ posts: [processing({ provider, platform_account_id: null })], accounts: [account({ id: "other", provider })] });
    assert.equal(r.row().status, "failed", provider);
    assert.match(r.row().last_error, provider === "bluesky" ? /disconnected before this could be posted/ : /disconnected before we could confirm/);
    // YouTube's id is not kept without its account; the message above then makes Retry ask first.
    assert.equal(r.row().ig_container_id === null, provider === "youtube", provider);
    assert.equal(r.calls.instagram.length + r.calls.tiktokToken.length + r.calls.youtubeApi.length + r.calls.bluesky.length, 0, provider);
  }
});

test("retryFailed checks on an upload the platform holds and leaves a possibly live post alone", async () => {
  const r = await run({ query: "&retryFailed=1", posts: [
    post({ status: "failed", provider: "tiktok", ig_container_id: "c1", last_error: "Still processing at TikTok." }),
    post({ id: "maybe", status: "failed", provider: "bluesky", ig_container_id: "job", last_error: "This post may have been published, but Clip Dash couldn't save that. Check the platform before retrying, or it may post twice." }),
  ] });
  assert.equal(r.row().status, "ig_processing");
  assert.equal(r.row("maybe").status, "failed");
  assert.equal(r.calls.youtube.length, 0);
});
