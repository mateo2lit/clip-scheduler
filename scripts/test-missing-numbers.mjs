// Run: node --test scripts/test-missing-numbers.mjs
// A number a platform doesn't share is explained, never shown as zero or silently left out.
import test from "node:test";
import assert from "node:assert/strict";
import * as platformVersions from "../src/lib/platformVersions.ts";
import * as batches from "../src/lib/settleInBatches.ts";
import * as series from "../src/lib/followerSeries.ts";
import { fakeSupabase } from "./fakeSupabase.mjs";
import { loadModule, loadTs, nextServer, teamAuthAs } from "./harness.mjs";

const { coverageNotes } = loadTs("src/lib/analyticsCoverage.ts");
const plain = (v) => JSON.parse(JSON.stringify(v));
const today = new Date().toISOString().slice(0, 10);
const snap = (platform_account_id, provider) => ({ platform_account_id, provider, team_id: "t1", follower_count: 5, snapshot_date: today });

test("accounts without a follower count are named", () => {
  const accounts = [{ id: "t", provider: "tiktok" }, { id: "y1", provider: "youtube" }, { id: "y2", provider: "youtube" }, { id: "b", provider: "bluesky" }, { id: "l", provider: "linkedin" }];
  const notes = series.followerNotes(accounts, [snap("y1", "youtube")]);
  assert.equal(notes.length, 3, "LinkedIn is never counted, so it isn't mentioned");
  assert.match(notes[0], /^YouTube: 1 of 2 accounts aren't included/);
  assert.match(notes[1], /^TikTok followers aren't included\. TikTok only shares that number after an extra approval/);
  assert.match(notes[2], /^Bluesky followers aren't included, because no count was collected/);
  assert.deepEqual(series.followerNotes([{ id: "t", provider: "tiktok" }], [snap("t", "tiktok")]), [], "no note once TikTok's count arrives");
});

test("the followers answer carries the notes next to the totals", async () => {
  const { client } = fakeSupabase({
    platform_accounts: [{ id: "t", team_id: "t1", provider: "tiktok" }, { id: "y", team_id: "t1", provider: "youtube" }, { id: "other", team_id: "t2", provider: "x" }],
    follower_snapshots: [snap("y", "youtube")],
  });
  const { exports } = loadModule("src/app/api/analytics/followers/route.ts", {
    "next/server": nextServer,
    "@/lib/supabaseAdmin": { supabaseAdmin: client },
    "@/lib/teamAuth": teamAuthAs({ userId: "u", teamId: "t1", role: "owner" }),
    "@/lib/followerSeries": series,
  });
  const body = await (await exports.GET(new Request("https://clipdash.test/api/analytics/followers?range=1m"))).json();
  assert.equal(body.totalFollowers, 5);
  assert.equal(body.notes.length, 1);
  assert.match(body.notes[0], /TikTok/);
});

test("Instagram refusing views is reported, but a post with too few viewers is not a refusal", async () => {
  const read = async (error) => {
    const { exports } = loadModule("src/lib/metricsFetchers.ts", {
      "@/lib/platformVersions": platformVersions, "@/lib/settleInBatches": batches, "@/lib/youtube": {},
    }, { network: Array(4).fill({ status: 400, body: { error } }) });
    return plain(await exports.fetchInstagramMetrics([{ id: "1", title: "t", platform_post_id: "u", platform_media_id: "9", posted_at: "2026-12-01", lifetime_metrics: { like_count: 1, comments_count: 2 } }], "tok"));
  };
  const refused = await read({ code: 10, message: "(#10) Application does not have permission for this action" });
  assert.equal(refused.viewsRefused, true);
  assert.equal(refused.metrics[0].views, null);
  assert.equal((await read({ code: 10, message: "Not enough viewers for the media to show insights" })).viewsRefused, undefined);
});

test("YouTube numbers that are left out are unknown, and a real 0 stays 0", async () => {
  const statistics = { a: { viewCount: "50", likeCount: "3", commentCount: "0" }, b: { viewCount: "0", likeCount: "0" }, c: { viewCount: "7", commentCount: "2" } };
  const videos = { list: async ({ id }) => ({ data: { items: id.map((v) => ({ id: v, statistics: statistics[v] })) } }) };
  const { exports } = loadModule("src/lib/metricsFetchers.ts", {
    "@/lib/platformVersions": platformVersions, "@/lib/settleInBatches": batches,
    "@/lib/youtube": { getYouTubeOAuthClient: async () => ({}), getYouTubeApi: () => ({ videos }) },
  });
  const { metrics } = plain(await exports.fetchYouTubeMetrics(["a", "b", "c"].map((id) => ({ id, title: id, platform_post_id: id, posted_at: "2026-12-01" })), "r"));
  assert.deepEqual(metrics.map((m) => [m.views, m.likes, m.comments]), [[50, 3, 0], [0, 0, null], [7, null, 2]]);
});

test("posts Instagram doesn't answer for are mentioned instead of dropped", async () => {
  const { exports } = loadModule("src/lib/metricsFetchers.ts", {
    "@/lib/platformVersions": platformVersions, "@/lib/settleInBatches": batches, "@/lib/youtube": {},
  }, { network: Array(3).fill({ status: 500 }) });
  const r = await exports.fetchInstagramMetrics([{ id: "1", title: "t", platform_post_id: "u", platform_media_id: "9", posted_at: "2026-12-01" }], "tok");
  assert.equal(r.metrics.length, 0);
  assert.equal(r.error, "Instagram: 1 post couldn't be read and is not counted.");
});

test("the analytics page gets a line for refused views and for saved numbers", () => {
  const NOW = Date.now();
  const cov = [
    { platform: "instagram", accountName: "Me", posts: 4, truncated: false, oldest: null, viewsRefused: true },
    { platform: "instagram", accountName: "Empty", posts: 0, truncated: false, oldest: null, viewsRefused: true },
    { platform: "x", accountName: "", posts: 2, truncated: false, oldest: null, checkedAt: new Date(NOW - 3.5 * 3_600_000).toISOString() },
  ];
  const labels = { instagram: "Instagram", x: "X" };
  const notes = plain(coverageNotes(cov, "1w", "all", labels, NOW));
  assert.equal(notes.length, 2);
  assert.match(notes[0], /^Instagram \(Me\): views are missing, not zero\./);
  assert.equal(notes[1], "X: numbers from 3 hours ago. They update every few hours.");
  assert.equal(coverageNotes(cov, "1w", "x", labels, NOW).length, 1);
});
