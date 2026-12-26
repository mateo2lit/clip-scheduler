// Run: node --test scripts/test-analytics-numbers.mjs
// Views a platform doesn't report are "unknown", never 0: they stay out of the engagement rate
// and print as a dash. Also covers what the exports write, the coverage notes, the follower
// series and competitor growth.
import test from "node:test";
import assert from "node:assert/strict";
import * as periods from "../src/lib/analyticsPeriods.ts";
import * as csv from "../src/lib/csv.ts";
import { engagementRate, formatRate, knownViews } from "../src/lib/engagement.ts";
import { followerSeries } from "../src/lib/followerSeries.ts";
import { cleanHandle, daysAgo, growthOver } from "../src/lib/competitorGrowth.ts";
import { withDeadline } from "../src/lib/withDeadline.ts";
import { bestTimes, MIN_POSTS } from "../src/lib/bestTimes.ts";
import { loadModule } from "./harness.mjs";

const NOW = Date.parse("2026-12-25T12:00:00Z");
const DAY = 86_400_000;
const { exports: coverage } = loadModule("src/lib/analyticsCoverage.ts", { "./analyticsPeriods": periods });
const { exports: report } = loadModule("src/lib/analyticsReport.ts", { "./csv": csv });
const plain = (v) => JSON.parse(JSON.stringify(v));

const youtube = { views: 1000, likes: 20, comments: 0 };
const facebook = { views: null, likes: 500, comments: 10 };

test("engagement counts only posts whose views are known", () => {
  assert.equal(engagementRate([youtube, facebook]), 2);
  assert.equal(engagementRate([facebook]), null);
  assert.equal(engagementRate([{ views: 0, likes: 0, comments: 0 }]), null);
  assert.equal(formatRate(null), "--");
  assert.equal(formatRate(2), "2.0%");
  assert.equal(knownViews([facebook]), null);
  assert.equal(knownViews([youtube, facebook]), 1000);
});

test("totals skip unknown views", () => {
  assert.equal(periods.sumTotals([youtube, facebook]).views, 1000);
});

test("CSV leaves unknown numbers empty and starts with the UTF-8 mark", () => {
  const out = report.analyticsCsv([{ title: 'Say "hi"', platform: "facebook", views: null, likes: 5, comments: 1, postedAt: "d" }]);
  assert.ok(out.startsWith("\uFEFFTitle,"));
  assert.equal(out.split("\n")[1], '"Say ""hi""",facebook,,5,1,,,,d');
});

test("text that a spreadsheet would run as a formula is written as text", () => {
  for (const t of ["=1+1", "+1", "-1", "@SUM(A1)", " =1"]) assert.equal(csv.csvText(t), `"'${t}"`);
  assert.equal(csv.csvText("plain - text"), '"plain - text"');
});

test("PDF text drops what the built-in font can't print; file names carry the filter", () => {
  assert.equal(report.pdfText("Caf\u00e9 \u201cwin\u201d \u{1F525}\u{1F525} #clip"), 'Caf\u00e9 "win" #clip');
  assert.equal(report.pdfText("\u65e5\u672c\u8a9e"), "(title can't be shown in this PDF)");
  assert.equal(report.reportFilename("youtube", "1w", "pdf", new Date(NOW)), "clipdash-analytics-youtube-1w-2026-12-25.pdf");
  assert.equal(report.reportFilename("all", "1w", "csv", new Date(NOW)), "clipdash-analytics-1w-2026-12-25.csv");
});

test("a capped account gets a note and turns the comparison off only where it matters", () => {
  const at = (days) => new Date(NOW - days * DAY).toISOString();
  const cov = (oldest, truncated = true) => [{ platform: "tiktok", accountName: "Me", posts: 300, truncated, oldest }, { platform: "youtube", accountName: "", posts: 3, truncated: false, oldest: at(2) }];
  const labels = { tiktok: "TikTok", youtube: "YouTube" };
  // Read back 40 days: 30 days is covered, the 30 before that is not.
  assert.deepEqual(plain(coverage.coverageNotes(cov(at(40)), "1m", "all", labels, NOW)), []);
  assert.equal(coverage.canCompare(cov(at(40)), "1m", "all", NOW), false);
  assert.equal(coverage.canCompare(cov(at(40)), "1w", "all", NOW), true);
  assert.equal(coverage.canCompare(cov(at(40)), "1m", "youtube", NOW), true);
  // Read back 10 days: the 30-day numbers are partial.
  const [note] = coverage.coverageNotes(cov(at(10)), "1m", "all", labels, NOW);
  assert.match(note, /^TikTok \(Me\): covers only your latest posts, back to /);
  assert.deepEqual(plain(coverage.coverageNotes(cov(at(10)), "1m", "youtube", labels, NOW)), []);
  assert.equal(coverage.canCompare(cov(at(10), false), "1m", "all", NOW), true);
});

test("a missing follower snapshot keeps the last known count", () => {
  const s = (platform_account_id, provider, follower_count, snapshot_date) => ({ platform_account_id, provider, follower_count, snapshot_date });
  const { chartData, latestTotals } = followerSeries([
    s("ig", "instagram", 50_000, "2026-12-01"), s("yt1", "youtube", 100, "2026-12-01"), s("yt2", "youtube", 40, "2026-12-01"),
    s("yt1", "youtube", 110, "2026-12-02"),
  ], "2026-12-02");
  assert.equal(chartData.length, 1, "days before the window only supply starting counts");
  assert.deepEqual(chartData[0], { instagram: 50_000, youtube: 150, date: "2026-12-02", total: 50_150 });
  assert.deepEqual(latestTotals, { instagram: 50_000, youtube: 150 });
});

test("competitor growth uses the snapshot nearest to 7 or 30 days ago", () => {
  const snaps = Array.from({ length: 41 }, (_, i) => ({ follower_count: 1000 - i * 10, post_count: 0, snapshot_date: daysAgo(i, NOW) }));
  assert.equal(growthOver(1000, snaps, 7, NOW), 70);
  assert.equal(growthOver(1000, snaps, 30, NOW), 300);
  assert.equal(growthOver(1000, snaps.slice(0, 5), 7, NOW), null);
  assert.equal(cleanHandle("bluesky", " @Me.Bsky.Social "), "me.bsky.social");
  assert.equal(cleanHandle("youtube", "@@MrBeast"), "MrBeast");
});

test("one platform that never answers is given up on", async () => {
  await assert.rejects(withDeadline(new Promise(() => {}), 10, "TikTok took too long"), /TikTok took too long/);
  assert.equal(await withDeadline(Promise.resolve(3), 1000, "x"), 3);
});

// ── Best time to post ──

/** A post on the given weekday (0 = Sunday) and hour, local time, `weeks` full weeks ago. */
function timed(weekday, hour, weeks, extra) {
  const d = new Date(NOW - weeks * 7 * DAY);
  d.setDate(d.getDate() - ((d.getDay() - weekday + 7) % 7));
  d.setHours(hour, 0, 0, 0);
  return { platform: "youtube", postedAt: d.toISOString(), views: 100, likes: 0, comments: 0, ...extra };
}

test("a few posts, or one lucky one, never become a best time", () => {
  assert.equal(bestTimes([timed(2, 15, 1, { views: 5000 }), timed(3, 9, 1)], NOW).enough, false);
  const spread = Array.from({ length: MIN_POSTS + 1 }, (_, i) => timed(i % 7, (i % 3) * 8, 1));
  const { slots } = bestTimes([...spread, timed(2, 13, 1, { views: 50_000 })], NOW);
  assert.deepEqual(slots[2][3], { posts: 1, score: null });
});

test("times are judged against the usual result on each platform", () => {
  const posts = [
    ...Array.from({ length: 20 }, (_, i) => timed(1, 9, i + 1)),
    ...Array.from({ length: 3 }, (_, i) => timed(2, 13, i + 1, { views: 300 })),
    // No views on Facebook: likes and comments are compared instead.
    ...Array.from({ length: 5 }, (_, i) => timed(4, 9, i + 1, { platform: "facebook", views: null, likes: 10 })),
    ...Array.from({ length: 3 }, (_, i) => timed(5, 9, i + 1, { platform: "facebook", views: null, likes: 40 })),
  ];
  const { slots, enough } = bestTimes(posts, NOW);
  assert.equal(enough, true);
  assert.deepEqual(slots[1][2], { posts: 20, score: 1 });
  assert.deepEqual(slots[2][3], { posts: 3, score: 3 });
  assert.deepEqual(slots[5][2], { posts: 3, score: 4 });
});

test("posts from the last two days are left out", () => {
  const fresh = Array.from({ length: 30 }, () => ({ ...timed(1, 9, 1), postedAt: new Date(NOW - DAY).toISOString() }));
  assert.equal(bestTimes(fresh, NOW).settledPosts, 0);
});
