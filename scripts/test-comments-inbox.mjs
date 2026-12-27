// Run: node --test scripts/test-comments-inbox.mjs
// The inbox reads comments by comment date, page by page, and only offers actions that work:
// replies on YouTube, Facebook, Instagram and Bluesky, likes on Facebook.
import test from "node:test";
import assert from "node:assert/strict";
import * as platformVersions from "../src/lib/platformVersions.ts";
import * as batches from "../src/lib/settleInBatches.ts";
import * as blueskyUtils from "../src/lib/blueskyUtils.ts";
import * as tokenModule from "../src/lib/freshAccountToken.ts";
import { commentCoverage } from "../src/lib/commentCoverage.ts";
import { fakeSupabase } from "./fakeSupabase.mjs";
import { loadModule, nextServer, teamAuthAs } from "./harness.mjs";

const NOW = Date.now();
const DAY = 86_400_000;
const ago = (days) => new Date(NOW - days * DAY).toISOString();

const loadFetchers = ({ youtube = {}, network = [] } = {}) => loadModule("src/lib/commentFetchers.ts", {
  "@/lib/platformVersions": platformVersions,
  "@/lib/settleInBatches": batches,
  "@/lib/youtube": { getYouTubeOAuthClient: async () => ({}), getYouTubeApi: () => youtube },
}, { network });

// ── Reading ──

test("YouTube reads the whole channel's newest comments, so old videos are covered", async () => {
  const pages = { first: Array(100).fill(1), p2: [2, 3, 30] };
  const lists = [];
  const youtube = {
    channels: { list: async () => ({ data: { items: [{ id: "UCabc" }] } }) },
    commentThreads: { list: async (p) => {
      lists.push(p);
      assert.equal(p.allThreadsRelatedToChannelId, "UCabc");
      const key = p.pageToken ?? "first";
      return { data: { nextPageToken: key === "first" ? "p2" : "p3", items: pages[key].map((d, i) => ({ id: `${key}-${i}`, snippet: { videoId: "vid", topLevelComment: { id: `${key}-${i}`, snippet: { publishedAt: ago(d), textOriginal: "hi" } } } })) } };
    } },
    videos: { list: async (p) => ({ data: { items: p.id.map((id) => ({ id, snippet: { title: "Old video" } })) } }) },
  };
  const r = await loadFetchers({ youtube }).exports.fetchYouTubeComments({ refreshToken: "r", sinceIso: ago(7), accountId: "a", accountLabel: "A" });
  assert.equal(r.comments.length, 102);
  assert.equal(r.comments[0].postTitle, "Old video");
  assert.equal(r.truncated, false);
  assert.equal(lists.length, 2, "stops once comments are older than the period");
});

test("Facebook pages through a post's comments and keeps those from the period", async () => {
  const page = (days, next) => ({ body: { data: days.map((d, i) => ({ id: `${d}-${i}`, created_time: ago(d), message: "m" })), paging: next ? { next: "u", cursors: { after: next } } : {} } });
  const { exports, requests } = loadFetchers({ network: [page(Array(100).fill(1), "c1"), page([2, 40], null)] });
  const r = await exports.fetchFacebookComments([
    { id: "1", title: "t", platform_post_id: "1_2" },
    { id: "2", title: "t", platform_post_id: "1_3", lifetime_metrics: { comments: 0 } },
  ], "tok", "a", "A", ago(7));
  assert.equal(r.comments.length, 101);
  assert.equal(r.truncated, false);
  assert.equal(requests.length, 2, "no request for the post without comments");
  assert.equal(requests[1].url.searchParams.get("after"), "c1");
});

test("Facebook comments are read on past old ones, because their order isn't guaranteed", async () => {
  const page = (days, next) => ({ body: { data: days.map((d, i) => ({ id: `${d}-${i}-${next}`, created_time: ago(d), message: "m" })), paging: next ? { next: "u", cursors: { after: next } } : {} } });
  const read = (network) => {
    const { exports, requests } = loadFetchers({ network });
    return exports.fetchFacebookComments([{ id: "1", title: "t", platform_post_id: "1_2" }], "tok", "a", "A", ago(7)).then((r) => ({ ...r, requests }));
  };
  const all = await read([page([...Array(100).fill(30)], "c1"), page([30, ...Array(30).fill(1)], null)]);
  assert.equal(all.comments.length, 30);
  assert.equal(all.truncated, false);
  assert.equal(Number(all.requests[0].url.searchParams.get("since")), Math.floor(Date.parse(ago(7)) / 1000));
  const capped = await read([page([30], "c1"), page([1], "c2"), page([30], "c3")]);
  assert.equal(capped.comments.length, 1);
  assert.equal(capped.truncated, true, "pages were left unread");
});

test("a very busy post is reported as cut short", async () => {
  const full = (n) => ({ body: { data: Array.from({ length: 50 }, (_, i) => ({ id: `${n}-${i}`, timestamp: ago(1), text: "m" })), paging: { next: "u", cursors: { after: `c${n}` } } } });
  const { exports } = loadFetchers({ network: [full(1), full(2), full(3)] });
  const r = await exports.fetchInstagramComments([{ id: "1", title: "t", platform_post_id: "x", platform_media_id: "9" }], "tok", "ig", "a", "A", ago(7));
  assert.equal(r.comments.length, 150);
  assert.equal(r.truncated, true);
});

// ── More than one page of posts ──

const igPosts = (n) => Array.from({ length: n }, (_, i) => ({ id: `${i}`, title: "t", platform_post_id: `p${i}`, platform_media_id: `${i}`, lifetime_metrics: { comments_count: 1 } }));
const readIg = async (posts, network) => {
  const { exports, requests } = loadFetchers({ network });
  return { ...(await exports.fetchInstagramComments(posts, "tok", "ig", "a", "A", ago(7))), requests };
};
const oneComment = { body: { data: [{ id: "c", timestamp: ago(1), text: "m" }] } };

test("a platform's rate limit stops the reading, keeps what was read and says so", async () => {
  const limited = { status: 403, body: { error: { code: 4, message: "Application request limit reached" } } };
  const r = await readIg(igPosts(30), [...Array(10).fill(oneComment), oneComment, ...Array(9).fill(limited)]);
  assert.equal(r.requests.length, 20, "the last 10 posts are not asked for");
  assert.equal(r.comments.length, 11);
  assert.equal(r.truncated, true);
  assert.match(r.error, /Instagram: comments can't be read this often.*try again later/);
});

test("a login that may not read comments isn't asked for every post", async () => {
  const r = await readIg(igPosts(30), Array(10).fill({ status: 400, body: { error: { code: 10 } } }));
  assert.equal(r.requests.length, 10);
  assert.equal(r.error, "Reconnect Instagram to see comments");
});

test("reading stops in time for the page when a platform is slow", async () => {
  let clock = NOW;
  class SlowDate extends Date { static now() { return (clock += 7_000); } }
  const { exports, requests } = loadModule("src/lib/commentFetchers.ts", {
    "@/lib/platformVersions": platformVersions, "@/lib/settleInBatches": batches, "@/lib/youtube": {},
  }, { network: Array(60).fill(oneComment), Date: SlowDate });
  const r = await exports.fetchInstagramComments(igPosts(60), "tok", "ig", "a", "A", "2020-01-01");
  assert.equal(requests.length, 30);
  assert.equal(r.comments.length, 30, "what was read is kept");
  assert.equal(r.truncated, true);
});

test("a failed read is reported, not shown as a post without comments", async () => {
  const ig = await readIg(igPosts(2), [{ status: 500, body: { error: { message: "An unknown error occurred" } } }, oneComment]);
  assert.equal(ig.error, "Instagram: An unknown error occurred");
  assert.equal(ig.comments.length, 1);
  const bluesky = async (answer) => {
    const { exports } = loadFetchers({ network: [answer] });
    return exports.fetchBlueskyComments([{ id: "1", title: "t", platform_post_id: "at://x" }], "a", "A", ago(7));
  };
  assert.equal((await bluesky({ status: 502 })).error, "Bluesky: HTTP 502");
  assert.equal((await bluesky({ status: 400, body: { error: "InvalidRequest", message: "Bad uri" } })).error, "Bluesky: Bad uri");
  assert.equal((await bluesky({ status: 400, body: { error: "NotFound", message: "Post not found" } })).error, undefined, "a deleted post has no comments");
});

test("Bluesky says when it limits reading", async () => {
  const { exports } = loadFetchers({ network: [{ status: 429 }] });
  const r = await exports.fetchBlueskyComments([{ id: "1", title: "t", platform_post_id: "at://x" }], "a", "A", ago(7));
  assert.match(r.error, /Bluesky: comments can't be read this often/);
});

test("the inbox looks at the latest 100 posts per account and says how far back that goes", async () => {
  const asked = [];
  const accounts = ["facebook", "instagram", "bluesky"].map((provider) => ({ id: provider, team_id: "t1", provider, page_id: "p", page_access_token: "t", ig_user_id: "i", access_token: "t", platform_user_id: "d" }));
  const list = (name, answer) => async (p) => (asked.push([name, p.maxResults, p.sinceIso]), answer);
  const { exports } = loadModule("src/app/api/comments/route.ts", {
    "next/server": nextServer,
    "@/lib/supabaseAdmin": { supabaseAdmin: fakeSupabase({ platform_accounts: accounts }).client },
    "@/lib/teamAuth": teamAuthAs({ userId: "u", teamId: "t1", role: "owner" }),
    "@/lib/commentFetchers": {
      fetchFacebookComments: async () => ({ comments: [] }),
      fetchInstagramComments: async () => ({ comments: [], truncated: true }),
      fetchBlueskyComments: async () => ({ comments: [] }),
    },
    "@/lib/recentPlatformPosts": {
      fetchRecentFacebookPosts: list("facebook", { posts: Array(100).fill({}), truncated: true, oldest: "2026-03-02T10:00:00+0000" }),
      fetchRecentInstagramPosts: list("instagram", { posts: Array(12).fill({}), truncated: false, oldest: "2026-01-01T00:00:00Z" }),
      fetchRecentBlueskyPosts: list("bluesky", { posts: [], error: "Bluesky recent posts: HTTP 500" }),
    },
    "@/lib/x": {},
    "@/lib/xReadCache": {},
    "@/lib/freshAccountToken": tokenModule,
    "@/lib/settleProviders": await import("../src/lib/settleProviders.ts"),
    "@/lib/withDeadline": await import("../src/lib/withDeadline.ts"),
    "@/lib/commentCoverage": { commentCoverage },
  });
  const body = await (await exports.GET(new Request("https://clipdash.test/api/comments?range=7d"))).json();
  assert.deepEqual(asked, [["facebook", 100, undefined], ["instagram", 100, undefined], ["bluesky", 100, undefined]]);
  assert.deepEqual(body.coverage, [
    "Facebook: your latest 100 posts, back to Mar 2, 2026.",
    "Instagram: all your posts.",
    "Some comments on Instagram are not shown, because there were too many to read at once.",
  ]);
  assert.deepEqual(body.errors, ["Bluesky recent posts: HTTP 500"]);
});

test("the page says which posts were read", () => {
  const read = (platform, posts, oldest, allPosts = false) => ({ platform, posts, oldest, allPosts });
  assert.deepEqual(commentCoverage(["youtube", "facebook", "bluesky", "x"], [read("facebook", 3, null, true), read("bluesky", 5, null, true)], new Set(["youtube"]), 100), [
    "YouTube: all your videos, newest comments only. Older ones in this period are not shown.",
    "Facebook and Bluesky: all your posts.",
    "X: replies from the last 7 days to your recent video posts.",
  ]);
  assert.deepEqual(commentCoverage(["facebook"], [read("facebook", 100, "2026-02-01"), read("facebook", 100, "2026-05-01"), read("facebook", 2, "2026-05-01", true)], new Set(), 100),
    ["Facebook: your latest 100 posts per account, back to May 1, 2026."]);
  assert.deepEqual(commentCoverage(["facebook"], [read("facebook", 40, "2026-02-01")], new Set(), 100), ["Facebook: your latest posts, back to Feb 1, 2026."]);
  assert.deepEqual(commentCoverage([], [], new Set(), 100), []);
});

// ── Replying and liking ──

const COMMENT = "at://did:plc:fan/app.bsky.feed.post/3abc";
const jwt = (secondsLeft) => `h.${btoa(JSON.stringify({ exp: Math.floor(Date.now() / 1000) + secondsLeft }))}.s`;

function loadReply({ account = {}, network = [], refreshed } = {}) {
  const fake = fakeSupabase({ platform_accounts: [{ id: "a1", team_id: "t1", provider: "bluesky", platform_user_id: "did:plc:me", access_token: jwt(3600), refresh_token: "r1", expiry: null, ...account }] });
  const refreshes = [];
  const reply = loadModule("src/lib/blueskyReply.ts", {
    "@/lib/blueskyUtils": blueskyUtils,
    "@/lib/blueskyUpload": {
      detectBlueskyFacets: () => [],
      resolveBlueskyPdsServiceUrl: async () => "https://pds.test",
      refreshBlueskySession: async (url, token) => (refreshes.push(token), refreshed ?? assert.fail("unexpected refresh")),
    },
  }, { network });
  const route = loadModule("src/app/api/comments/reply/route.ts", {
    "next/server": nextServer,
    "@/lib/supabaseAdmin": { supabaseAdmin: fake.client },
    "@/lib/teamAuth": teamAuthAs({ userId: "u", teamId: "t1", role: "owner" }),
    "@/lib/youtube": {},
    "@/lib/platformVersions": platformVersions,
    "@/lib/freshAccountToken": tokenModule,
    "@/lib/blueskyReply": reply.exports,
  });
  const send = async (body) => {
    const res = await route.exports.POST(new Request("https://clipdash.test/api/comments/reply", {
      method: "POST", body: JSON.stringify({ platform: "bluesky", commentId: COMMENT, text: "Thanks!", platformAccountId: "a1", ...body }),
    }));
    return { status: res.status, body: await res.json() };
  };
  return { send, requests: reply.requests, refreshes, row: fake.tables.platform_accounts[0] };
}
const lookup = (record = {}) => ({ body: { posts: [{ uri: COMMENT, cid: "cid-parent", record }] } });
const recordOf = (req) => JSON.parse(req.options.body);

test("a Bluesky reply points at the comment and at the post that started the thread", async () => {
  const root = { uri: "at://did:plc:me/app.bsky.feed.post/3root", cid: "cid-root" };
  const t = loadReply({ network: [lookup({ reply: { root } }), { body: { uri: "at://new" } }] });
  assert.deepEqual(await t.send(), { status: 200, body: { ok: true } });
  const sent = recordOf(t.requests[1]);
  assert.equal(t.requests[1].url.href, "https://pds.test/xrpc/com.atproto.repo.createRecord");
  assert.equal(sent.repo, "did:plc:me");
  assert.equal(sent.record.text, "Thanks!");
  assert.deepEqual(sent.record.reply, { parent: { uri: COMMENT, cid: "cid-parent" }, root });
  assert.deepEqual(t.refreshes, [], "a valid session is used as is");
});

test("an expired Bluesky session is renewed and saved before replying", async () => {
  const t = loadReply({ account: { access_token: jwt(-10) }, refreshed: { accessJwt: "fresh", refreshJwt: "r2" }, network: [lookup(), { body: { uri: "at://new" } }] });
  assert.equal((await t.send()).status, 200);
  assert.equal(t.requests[1].options.headers.Authorization, "Bearer fresh");
  assert.equal(t.row.refresh_token, "r2");
});

test("a deleted comment or a too long reply gets a clear answer", async () => {
  const gone = await loadReply({ network: [{ body: { posts: [] } }] }).send();
  assert.equal(gone.status, 400);
  assert.match(gone.body.error, /no longer on Bluesky/);
  const long = await loadReply().send({ text: "a".repeat(301) });
  assert.equal(long.status, 400);
  assert.match(long.body.error, /at most 300/);
});

test("X replies are refused, and the account must match the platform", async () => {
  const x = await loadReply({ account: { provider: "x" } }).send({ platform: "x", commentId: "1" });
  assert.equal(x.status, 400);
  assert.match(x.body.error, /aren't available for this platform/);
  assert.equal((await loadReply({ account: { provider: "x" } }).send()).status, 400);
});

test("a like is only reported as done on Facebook", async () => {
  for (const provider of ["youtube", "instagram", "bluesky", "x", "facebook"]) {
    const fake = fakeSupabase({ platform_accounts: [{ id: "a1", team_id: "t1", provider, page_access_token: "p" }] });
    const { exports, requests } = loadModule("src/app/api/comments/like/route.ts", {
      "next/server": nextServer,
      "@/lib/supabaseAdmin": { supabaseAdmin: fake.client },
      "@/lib/teamAuth": teamAuthAs({ userId: "u", teamId: "t1", role: "owner" }),
      "@/lib/platformVersions": platformVersions,
    }, { network: [{ body: { success: true } }] });
    const res = await exports.POST(new Request("https://clipdash.test", { method: "POST", body: JSON.stringify({ platform: provider, commentId: "c", platformAccountId: "a1" }) }));
    assert.equal((await res.json()).ok, provider === "facebook", provider);
    assert.equal(requests.length, provider === "facebook" ? 1 : 0);
  }
});
