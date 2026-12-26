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

test("the page says which posts were read", () => {
  assert.deepEqual(commentCoverage(["youtube", "facebook", "bluesky", "x"], new Set(["facebook"]), 25), [
    "YouTube: all your videos.",
    "Facebook and Bluesky: your latest 25 posts.",
    "X: replies from the last 7 days to your recent video posts.",
    "Some older comments on busy Facebook posts are not shown.",
  ]);
  assert.deepEqual(commentCoverage([], new Set(), 25), []);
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
