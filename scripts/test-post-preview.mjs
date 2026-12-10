// Run: node --test scripts/test-post-preview.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { loadTs } from "./harness.mjs";
import { makeDb, loadService, T, NOW, HOUR, iso, id } from "./apiFixtures.mjs";

const p = () => loadTs("src/lib/services/postPreview.ts");
const text = (provider, title, description, settings = {}) => JSON.parse(JSON.stringify(p().publishedText({ provider, title, description, settings })));

test("TikTok: one caption from title + description, without the Untitled Clip placeholder", () => {
  assert.deepEqual(text("tiktok", "Untitled Clip", "Hi"), { title: null, caption: "Hi" });
  assert.deepEqual(text("tiktok", "Big news", "Hi"), { title: null, caption: "Big news\n\nHi" });
  assert.deepEqual(text("tiktok", "", ""), { title: null, caption: "Clip Scheduler Upload" });
  assert.deepEqual(text("tiktok", "T", "D", { title_override: "O", description_override: "P" }), { title: null, caption: "O\n\nP" });
});

test("Instagram, Bluesky and X put a title in front of the caption; an override wins on Bluesky and X", () => {
  assert.deepEqual(text("instagram", "", "Hi"), { title: null, caption: "Hi" });
  assert.deepEqual(text("instagram", "T", "Hi"), { title: null, caption: "T\n\nHi" });
  assert.deepEqual(text("bluesky", "T", "Hi", { description_override: "O" }), { title: null, caption: "O" });
  assert.deepEqual(text("x", "", "Hi"), { title: null, caption: "Hi" });
});

test("Facebook, LinkedIn, YouTube and Pinterest send a title and a description", () => {
  assert.deepEqual(text("facebook", null, "D"), { title: "Clip Scheduler Upload", caption: "D" });
  assert.deepEqual(text("linkedin", "T", "D", { title_override: "O" }), { title: "O", caption: "D" });
  assert.deepEqual(text("youtube", "T", "D"), { title: "T", caption: "D" });
  assert.deepEqual(text("pinterest", null, "D", { description_override: "P" }), { title: "Clip Dash Upload", caption: "P" });
});

test("caption limits: X 280, Bluesky 300 graphemes, Instagram/TikTok 2200, LinkedIn 3000, YouTube title 100, Pinterest 100/800", () => {
  const c = (platform, t) => JSON.parse(JSON.stringify(p().captionProblem(platform, t)));
  assert.deepEqual(c("x", { title: null, caption: "a".repeat(281) }), { field: "caption", limit: 280, length: 281 });
  assert.equal(c("x", { title: null, caption: "a".repeat(280) }), null);
  assert.equal(c("bluesky", { title: null, caption: "👍🏽".repeat(300) }), null);
  assert.deepEqual(c("bluesky", { title: null, caption: "👍🏽".repeat(301) }), { field: "caption", limit: 300, length: 301 });
  assert.deepEqual(c("youtube", { title: "t".repeat(101), caption: "" }), { field: "title", limit: 100, length: 101 });
  assert.deepEqual(c("pinterest", { title: "t", caption: "d".repeat(801) }), { field: "caption", limit: 800, length: 801 });
  assert.equal(c("facebook", { title: "t", caption: "d".repeat(50_000) }), null);
});

test("project guard: 80 API-made YouTube posts per 24 hours across all teams", async () => {
  const row = (n, over = {}) => ({ id: id(900 + n), team_id: n % 2 ? T.team : T.otherTeam, provider: "youtube", source: "api", status: "scheduled", created_at: iso(NOW - HOUR), ...over });
  const rows = [...Array.from({ length: 79 }, (_, n) => row(n)), row(80, { source: "web" }), row(81, { created_at: iso(NOW - 25 * HOUR) })];
  const l = loadService("src/lib/services/limits.ts", makeDb({ scheduled_posts: rows }));
  await l.checkProjectYouTubeGuard(1, new Date(NOW));
  await assert.rejects(l.checkProjectYouTubeGuard(2, new Date(NOW)), (e) => e.code === "cap_reached" && e.details.scope === "project_youtube" && /80 YouTube posts/.test(e.message));
});

test("project guard counts MCP posts and the cap statuses only; legacy rows without a source never count", async () => {
  const row = (n, over = {}) => ({ id: id(700 + n), team_id: T.team, provider: "youtube", source: "mcp", status: "pending_approval", created_at: iso(NOW - HOUR), ...over });
  const counted = Array.from({ length: 78 }, (_, n) => row(n, { status: ["pending_approval", "scheduled", "posting", "ig_processing", "posted"][n % 5] }));
  const ignored = [
    row(90, { status: "failed" }),
    row(91, { status: "cancelled" }),
    row(92, { status: "draft" }),
    row(93, { source: undefined }), // legacy row: no source column value
    row(94, { provider: "tiktok", source: "api" }),
  ];
  for (const r of ignored) if (r.source === undefined) delete r.source;
  const l = loadService("src/lib/services/limits.ts", makeDb({ scheduled_posts: [...counted, ...ignored] }));
  assert.equal(l.PROJECT_YOUTUBE_API_DAILY_CAP, 80);
  await l.checkProjectYouTubeGuard(2, new Date(NOW));
  await assert.rejects(l.checkProjectYouTubeGuard(3, new Date(NOW)), (e) => e.code === "cap_reached" && e.details.count === 78);
  // Nothing new to add: never refused, whatever the count.
  await l.checkProjectYouTubeGuard(0, new Date(NOW));
});
