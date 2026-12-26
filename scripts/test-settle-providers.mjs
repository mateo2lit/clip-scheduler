// Run: node --test scripts/test-settle-providers.mjs
// /api/analytics/metrics and /api/comments read every connected platform live, and used to
// wait for each platform before starting the next, so one slow platform held up the page.
// They now start all platforms at once. The response must be exactly what the one-at-a-time
// version gave: same metrics/comments, same errors, in the same order.
import test from "node:test";
import assert from "node:assert/strict";
import * as deadline from "../src/lib/withDeadline.ts";
import * as commentCoverageModule from "../src/lib/commentCoverage.ts";
import * as xReadCacheModule from "../src/lib/xReadCache.ts";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import * as settle from "../src/lib/settleProviders.ts";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

test("platforms run at the same time, and results and errors keep the listed order", async () => {
  const started = [];
  const t0 = Date.now();
  const task = (name, delay, opts = {}) => ({
    accounts: [`${name}-1`, `${name}-2`],
    fetchError: `${name} fetch error`,
    run: async (acct, errors) => {
      started.push([acct, Date.now() - t0]);
      await wait(delay);
      if (opts.softError) errors.push(`${acct} soft`);
      if (opts.throwFor === acct) throw new Error(`${acct} broke`);
      if (opts.throwBare === acct) throw {};
      return [`${acct}-item`];
    },
  });
  const out = await settle.settleProviders([
    task("slow", 60, { softError: true }),
    task("fast", 1, { throwFor: "fast-2" }),
    task("mid", 20, { throwBare: "mid-1" }),
  ]);
  assert.ok(started.every(([, at]) => at < 40), `all accounts start before the slow one finishes: ${JSON.stringify(started)}`);
  assert.deepEqual(out.items, ["slow-1-item", "slow-2-item", "fast-1-item", "mid-2-item"]);
  assert.deepEqual(out.errors, ["slow-1 soft", "slow-2 soft", "fast-2 broke", "mid fetch error"]);
});

test("no accounts means nothing and no errors", async () => {
  assert.deepEqual(JSON.parse(JSON.stringify(await settle.settleProviders([{ accounts: [], fetchError: "x", run: async () => [] }]))), { items: [], errors: [] });
});

// ── The routes ────────────────────────────────────────────────────────────────

const ACCOUNTS = [
  { id: "yt", provider: "youtube", refresh_token: "r" },
  { id: "fb", provider: "facebook", page_id: "p", page_access_token: "pt" },
  { id: "ig", provider: "instagram", ig_user_id: "i", access_token: "it" },
  { id: "tt", provider: "tiktok", access_token: "tt" },
  { id: "bs", provider: "bluesky", platform_user_id: "did:x" },
  { id: "x", provider: "x", refresh_token: "xr", access_token: "old", platform_user_id: "u", expiry: null },
  { id: "pi", provider: "pinterest", access_token: "pa" },
];

function loadRoute(relative, mocks) {
  const compiled = ts.transpileModule(fs.readFileSync(path.join(root, relative), "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 }, fileName: relative,
  }).outputText;
  const all = {
    "next/server": { NextResponse: { json: (body, init) => Response.json(body, init) } },
    "@/lib/teamAuth": { getTeamContext: async () => ({ ok: true, ctx: { teamId: "team", userId: "u", role: "owner" } }) },
    "@/lib/supabaseAdmin": {
      supabaseAdmin: {
        from() {
          const b = new Proxy({}, { get: (_, p) => (p === "then" ? (r) => r({ data: ACCOUNTS, error: null }) : () => b) });
          return b;
        },
      },
    },
    "@/lib/x": { getXAccessToken: async () => ({ accessToken: "new", refreshToken: "nr", expiresAt: new Date(0) }) },
    "@/lib/settleProviders": settle,
    "@/lib/tiktok": { getTikTokAccessToken: async () => { throw new Error("not reached: freshAccountToken is stubbed"); } },
    "@/lib/freshAccountToken": { freshAccountToken: async (_db, account) => account.access_token },
    "@/lib/withDeadline": deadline,
    "@/lib/commentCoverage": commentCoverageModule,
    "@/lib/xReadCache": xReadCacheModule,
    ...mocks,
  };
  const exports = {};
  const context = vm.createContext({
    exports, Response, URL, Promise, Date, JSON, Map, Set, Error,
    console: { error() {}, warn() {}, log() {} },
    require(s) { if (Object.hasOwn(all, s)) return all[s]; throw new Error(`Unmocked import blocked: ${s}`); },
    fetch() { throw new Error("Unmocked network call blocked"); },
  });
  new vm.Script(compiled, { filename: relative }).runInContext(context, { timeout: 30000 });
  return exports;
}

/** A platform's discovery + fetch pair, with a delay, an optional soft error and an optional throw. */
function platform(name, { delay = 0, recentError, fetchError, throws, startLog }) {
  const recent = async () => {
    startLog.push(name);
    startLog.startedAt ??= {};
    startLog.startedAt[name] = Date.now();
    await wait(delay);
    if (throws) throw new Error(`${name} exploded`);
    return { posts: [{ id: name }], error: recentError };
  };
  const fetchItems = (kind) => async () => ({
    [kind]: [{ videoId: `${name}-1`, platform: name, views: 1, likes: 2, comments: 3, shares: 1, postedAt: "2026-12-01T00:00:00Z", publishedAt: "2026-12-01T00:00:00Z" }],
    error: fetchError,
  });
  return { recent, fetchItems };
}

test("analytics metrics: same body as before, with every platform started before the slow one ends", async () => {
  const startLog = [];
  const P = {
    youtube: platform("youtube", { delay: 300, recentError: "YouTube: quota", startLog }),
    facebook: platform("facebook", { startLog, fetchError: "Facebook: rate" }),
    instagram: platform("instagram", { throws: true, startLog }),
    tiktok: platform("tiktok", { startLog }),
    bluesky: platform("bluesky", { startLog }),
    x: platform("x", { startLog }),
    pinterest: platform("pinterest", { startLog }),
  };
  const route = loadRoute("src/app/api/analytics/metrics/route.ts", {
    "@/lib/metricsFetchers": {
      fetchYouTubeMetrics: P.youtube.fetchItems("metrics"), fetchFacebookMetrics: P.facebook.fetchItems("metrics"),
      fetchInstagramMetrics: P.instagram.fetchItems("metrics"), fetchBlueskyMetrics: P.bluesky.fetchItems("metrics"),
      fetchTikTokMetrics: P.tiktok.fetchItems("metrics"), fetchXMetrics: P.x.fetchItems("metrics"), fetchPinterestMetrics: P.pinterest.fetchItems("metrics"),
    },
    "@/lib/recentPlatformPosts": {
      fetchRecentYouTubePosts: P.youtube.recent, fetchRecentFacebookPosts: P.facebook.recent, fetchRecentInstagramPosts: P.instagram.recent,
      fetchRecentBlueskyPosts: P.bluesky.recent, fetchRecentTikTokPosts: P.tiktok.recent, fetchRecentXPosts: P.x.recent, fetchRecentPinterestPosts: P.pinterest.recent,
    },
  });
  const t0 = Date.now();
  const res = await route.GET(new Request("https://clipdash.test/api/analytics/metrics?range=1w"));
  const body = await res.json();
  assert.ok(Date.now() - t0 < 1500);
  assert.equal(startLog.length, 7);
  assert.equal(startLog[0], "youtube", "listed order is kept for starting too");
  // YouTube takes 300 ms; every other platform must start before it finishes.
  assert.ok(Object.values(startLog.startedAt).every((at) => at - t0 < 250), JSON.stringify(startLog.startedAt));
  assert.deepEqual(body.errors, ["YouTube: quota", "Facebook: rate", "instagram exploded"]);
  assert.deepEqual(body.metrics.map((m) => m.videoId), ["youtube-1", "facebook-1", "tiktok-1", "bluesky-1", "x-1", "pinterest-1"]);
  assert.deepEqual(body.totals, { views: 6, likes: 12, comments: 18, shares: 6 });
  assert.equal(body.ok, true);
  assert.equal(body.range, "1w");
  assert.deepEqual(Object.keys(body), ["ok", "errors", "range", "metrics", "totals", "coverage"]);
  assert.deepEqual(body.coverage.map((c) => c.platform).sort(), ["bluesky", "facebook", "pinterest", "tiktok", "x", "youtube"]);
});

test("comments: same body as before, platforms run at once", async () => {
  const startLog = [];
  const P = {
    youtube: platform("youtube", { delay: 300, startLog, fetchError: "YouTube: comments off" }),
    facebook: platform("facebook", { throws: true, startLog }),
    instagram: platform("instagram", { startLog, recentError: "Instagram: token" }),
    bluesky: platform("bluesky", { startLog }),
    x: platform("x", { startLog }),
  };
  const route = loadRoute("src/app/api/comments/route.ts", {
    "@/lib/commentFetchers": {
      // YouTube comments are read for the whole channel, so there is no post listing first.
      fetchYouTubeComments: async () => { await P.youtube.recent(); return P.youtube.fetchItems("comments")(); },
      fetchFacebookComments: P.facebook.fetchItems("comments"),
      fetchInstagramComments: P.instagram.fetchItems("comments"), fetchBlueskyComments: P.bluesky.fetchItems("comments"),
      fetchXComments: P.x.fetchItems("comments"),
    },
    "@/lib/recentPlatformPosts": {
      fetchRecentYouTubePosts: P.youtube.recent, fetchRecentFacebookPosts: P.facebook.recent, fetchRecentInstagramPosts: P.instagram.recent,
      fetchRecentBlueskyPosts: P.bluesky.recent, fetchRecentXPosts: P.x.recent,
    },
  });
  const t0 = Date.now();
  const res = await route.GET(new Request("https://clipdash.test/api/comments?range=14d"));
  const body = await res.json();
  assert.equal(startLog.length, 5);
  assert.ok(Object.values(startLog.startedAt).every((at) => at - t0 < 250), JSON.stringify(startLog.startedAt));
  assert.deepEqual(body.errors, ["YouTube: comments off", "facebook exploded", "Instagram: token"]);
  assert.deepEqual(body.comments.map((c) => c.videoId), ["youtube-1", "instagram-1", "bluesky-1", "x-1"]);
  assert.equal(body.commentCount, 4);
  assert.deepEqual(Object.keys(body), ["ok", "errors", "commentCount", "comments", "coverage"]);
});
