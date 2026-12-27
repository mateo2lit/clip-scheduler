// Run: node --test scripts/test-recent-posts.mjs
// Listing an account's posts: every platform is read page by page until the period or a cap is
// reached, and says when it stopped early. YouTube must not use search.list, which Google limits
// to about 100 calls a day for the whole app.
import test from "node:test";
import assert from "node:assert/strict";
import * as platformVersions from "../src/lib/platformVersions.ts";
import { loadModule } from "./harness.mjs";

const NOW = Date.now();
const DAY = 86_400_000;
const ago = (days) => new Date(NOW - days * DAY).toISOString();
const plain = (v) => JSON.parse(JSON.stringify(v));

function load({ youtube = {}, network = [] } = {}) {
  return loadModule("src/lib/recentPlatformPosts.ts", {
    "@/lib/platformVersions": platformVersions,
    "@/lib/youtube": { getYouTubeOAuthClient: async () => ({}), getYouTubeApi: () => youtube },
  }, { network });
}

// ── YouTube ──

/** `days`: age of each video, in playlist order. Items may be { up, live } for upload and publish age. */
function youtubeChannel(videos) {
  const units = { channels: 0, playlistItems: 0 };
  return {
    units,
    search: { list: () => assert.fail("search.list must not be used") },
    channels: { list: async (p) => (units.channels++, assert.equal(p.mine, true), { data: { items: [{ id: "UCabc", contentDetails: { relatedPlaylists: { uploads: "UUabc" } } }] } }) },
    playlistItems: {
      list: async (p) => {
        units.playlistItems++;
        assert.equal(p.playlistId, "UUabc");
        const from = Number(p.pageToken ?? 0);
        const next = from + p.maxResults;
        return { data: {
          nextPageToken: next < videos.length ? String(next) : undefined,
          items: videos.slice(from, next).map((v, i) => ({
            snippet: { title: `V${from + i}`, publishedAt: ago(v.up ?? v), thumbnails: {} },
            contentDetails: { videoId: `v${from + i}`, ...(v.live === null ? {} : { videoPublishedAt: ago(v.live ?? v.up ?? v) }) },
          })),
        } };
      },
    },
  };
}

test("YouTube reads the uploads playlist at 1 unit per call", async () => {
  const youtube = youtubeChannel([1, 2, 3, 90]);
  const { exports } = load({ youtube });
  const r = plain(await exports.fetchRecentYouTubePosts({ refreshToken: "r", maxResults: 300, sinceIso: ago(60) }));
  assert.deepEqual(r.posts.map((p) => p.platform_post_id), ["v0", "v1", "v2"]);
  assert.equal(r.truncated, false);
  assert.deepEqual(youtube.units, { channels: 1, playlistItems: 1 });
});

test("YouTube follows pages, keeps private videos, and finds one uploaded earlier but published now", async () => {
  const videos = [...Array.from({ length: 49 }, () => 5), { up: 6, live: null }, { up: 70, live: 2 }, ...Array.from({ length: 49 }, () => 80), ...Array.from({ length: 100 }, () => 90)];
  const youtube = youtubeChannel(videos);
  const { exports } = load({ youtube });
  const r = plain(await exports.fetchRecentYouTubePosts({ refreshToken: "r", maxResults: 300, sinceIso: ago(60) }));
  assert.equal(r.posts.length, 51);
  assert.ok(r.posts.some((p) => p.platform_post_id === "v49"), "private video, dated by its upload");
  assert.equal(youtube.units.playlistItems, 3, "stops after a page with nothing from the period");
});

test("a YouTube channel without uploads is empty, not an error", async () => {
  const youtube = youtubeChannel([]);
  youtube.playlistItems.list = async () => { throw Object.assign(new Error("playlistNotFound"), { code: 404 }); };
  const r = plain(await load({ youtube }).exports.fetchRecentYouTubePosts({ refreshToken: "r", maxResults: 10 }));
  assert.deepEqual(r.posts, []);
  assert.equal(r.error, undefined);
});

// ── TikTok ──

const ttPage = (days, cursor) => ({ body: { data: {
  videos: days.map((d, i) => ({ id: `${d}-${i}`, title: "t", create_time: Math.floor((NOW - d * DAY) / 1000), view_count: 10, like_count: 1, comment_count: 2, share_count: 3 })),
  has_more: cursor !== null, cursor,
} } });

test("TikTok goes past its 20-per-page limit until the period is covered", async () => {
  const { exports, requests } = load({ network: [ttPage(Array(20).fill(1), 111), ttPage(Array(20).fill(2), 222), ttPage([3, 65], 333)] });
  const r = plain(await exports.fetchRecentTikTokPosts({ accessToken: "t", maxResults: 300, sinceIso: ago(60) }));
  assert.equal(r.posts.length, 41);
  assert.equal(r.truncated, false);
  assert.equal(JSON.parse(requests[1].options.body).cursor, 111);
  assert.deepEqual(r.posts[0].lifetime_metrics, { view_count: 10, like_count: 1, comment_count: 2, share_count: 3 });
});

test("a cap is reported, with the date the numbers reach back to", async () => {
  const { exports } = load({ network: [ttPage(Array(20).fill(1), 111), ttPage(Array(20).fill(2), 222)] });
  const r = plain(await exports.fetchRecentTikTokPosts({ accessToken: "t", maxResults: 30, sinceIso: ago(60) }));
  assert.equal(r.posts.length, 30);
  assert.equal(r.truncated, true);
  assert.equal(Date.parse(r.oldest), Math.floor((NOW - 2 * DAY) / 1000) * 1000);
});

test("a later page failing keeps what was read and says so", async () => {
  const { exports } = load({ network: [ttPage(Array(20).fill(1), 111), { status: 500, body: {} }] });
  const r = plain(await exports.fetchRecentTikTokPosts({ accessToken: "t", maxResults: 300, sinceIso: ago(60) }));
  assert.equal(r.posts.length, 20);
  assert.equal(r.truncated, true);
  assert.match(r.error, /^TikTok recent posts: HTTP 500/);
});

// ── The others ──

test("Bluesky leaves out reposts of other people's posts", async () => {
  const item = (did, extra = {}) => ({ post: { uri: `at://${did}/app.bsky.feed.post/${Math.random()}`, author: { did }, record: { text: "x", createdAt: ago(1) }, likeCount: 4, replyCount: 1 }, ...extra });
  const { exports } = load({ network: [{ body: { feed: [item("did:me"), item("did:other", { reason: { $type: "app.bsky.feed.defs#reasonRepost" } }), item("did:other")] } }] });
  const r = plain(await exports.fetchRecentBlueskyPosts({ did: "did:me", maxResults: 100, sinceIso: ago(7) }));
  assert.equal(r.posts.length, 1);
  assert.deepEqual(r.posts[0].lifetime_metrics, { likeCount: 4, replyCount: 1 });
});

test("Facebook reads the counters with the list, and falls back to the plain list when refused", async () => {
  const post = { id: "p1", message: "m", created_time: ago(1) };
  const counted = { ...post, shares: { count: 2 }, comments: { summary: { total_count: 5 } }, reactions: { summary: { total_count: 9 } } };
  const ok = load({ network: [{ body: { data: [counted] } }] });
  const a = plain(await ok.exports.fetchRecentFacebookPosts({ pageId: "1", pageAccessToken: "t", maxResults: 50, sinceIso: ago(7) }));
  assert.deepEqual(a.posts[0].lifetime_metrics, { reactions: 9, comments: 5, shares: 2 });

  const refused = load({ network: [{ status: 500, body: { error: { message: "Please reduce the amount of data" } } }, { body: { data: [post] } }] });
  const b = plain(await refused.exports.fetchRecentFacebookPosts({ pageId: "1", pageAccessToken: "t", maxResults: 50, sinceIso: ago(7) }));
  assert.equal(b.error, undefined);
  assert.equal(b.posts[0].lifetime_metrics, null);
  assert.equal(refused.requests[1].url.searchParams.get("fields"), "id,message,created_time,full_picture");
});

test("Facebook and Instagram follow the after cursor", async () => {
  const page = (n, next) => ({ body: { data: Array.from({ length: n }, (_, i) => ({ id: `${next}-${i}`, created_time: ago(1), timestamp: ago(1) })), paging: next ? { next: "https://x", cursors: { after: next } } : { cursors: { after: "end" } } } });
  for (const [fn, args] of [["fetchRecentFacebookPosts", { pageId: "1", pageAccessToken: "t" }], ["fetchRecentInstagramPosts", { igUserId: "1", accessToken: "t" }]]) {
    const { exports, requests } = load({ network: [page(50, "c1"), page(10, null)] });
    const r = plain(await exports[fn]({ ...args, maxResults: 100, sinceIso: ago(7) }));
    assert.equal(r.posts.length, 60, fn);
    assert.equal(r.truncated, false);
    assert.equal(requests[1].url.searchParams.get("after"), "c1");
  }
});

test("X reads one page, only from the period, because each post read is charged", async () => {
  const { exports, requests } = load({ network: [{ body: {
    data: [{ id: "1", text: "v", created_at: ago(1), attachments: { media_keys: ["m"] }, public_metrics: { like_count: 1, impression_count: 50 } }, { id: "2", text: "no video", created_at: ago(2) }],
    includes: { media: [{ media_key: "m", type: "video" }] }, meta: { next_token: "n" },
  } }] });
  const r = plain(await exports.fetchRecentXPosts({ accessToken: "t", platformUserId: "u", maxResults: 100, sinceIso: ago(7) }));
  assert.deepEqual(r.posts.map((p) => p.platform_post_id), ["1"]);
  assert.equal(r.truncated, true);
  assert.equal(requests.length, 1);
  assert.match(requests[0].url.searchParams.get("start_time"), /T\d\d:\d\d:\d\dZ$/);
});

test("Instagram likes the owner hides are left out of the counts, not listed as 0", async () => {
  const media = [{ id: "1", timestamp: ago(1), comments_count: 4 }, { id: "2", timestamp: ago(1), like_count: 0, comments_count: 0 }];
  const { exports } = load({ network: [{ body: { data: media } }] });
  const { posts } = plain(await exports.fetchRecentInstagramPosts({ igUserId: "i", accessToken: "t", maxResults: 5 }));
  assert.deepEqual(posts.map((p) => p.lifetime_metrics), [{ comments_count: 4 }, { like_count: 0, comments_count: 0 }]);
});

test("hashtags come from the whole caption, not the shortened title", async () => {
  const caption = `${"word ".repeat(60)}#Fun #fun #日本語 #a_1`;
  const { exports } = load({ network: [{ body: { data: [{ id: "1", caption, timestamp: ago(1) }] } }] });
  const [post] = plain(await exports.fetchRecentInstagramPosts({ igUserId: "i", accessToken: "t", maxResults: 5 })).posts;
  assert.equal(post.title.length, 120);
  assert.deepEqual(post.hashtags, ["#fun", "#日本語", "#a_1"]);
});
