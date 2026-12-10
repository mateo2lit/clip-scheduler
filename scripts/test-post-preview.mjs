// Run: node --test scripts/test-post-preview.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { loadTs } from "./harness.mjs";
import { makeDb, loadService, T, NOW, HOUR, iso, id } from "./apiFixtures.mjs";

const p = () => loadTs("src/lib/services/postPreview.ts");
// The checks below compare field, limit and length; the unit has its own test.
const withoutUnit = (r) => { if (!r) return r; const { unit, ...rest } = JSON.parse(JSON.stringify(r)); return rest; };
// Title and caption only; truncated / will_fail have their own tests.
const text = (provider, title, description, settings = {}) => {
  const { title: t, caption } = JSON.parse(JSON.stringify(p().publishedText({ provider, title, description, settings })));
  return { title: t, caption };
};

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
  assert.deepEqual(text("linkedin", "T", "D", { title_override: "O" }), { title: "O", caption: "O\n\nD" });
  assert.deepEqual(text("youtube", "T", "D"), { title: "T", caption: "D" });
  assert.deepEqual(text("pinterest", null, "D", { description_override: "P" }), { title: "Clip Dash Upload", caption: "P" });
});

test("caption limits: X 280, Bluesky 300 graphemes, Instagram/TikTok 2200, LinkedIn 3000, YouTube title 100, Pinterest 100/800", () => {
  const c = (platform, t) => withoutUnit(p().captionProblem(platform, t));
  assert.deepEqual(c("x", { title: null, caption: "a".repeat(281) }), { field: "caption", limit: 280, length: 281 });
  assert.equal(c("x", { title: null, caption: "a".repeat(280) }), null);
  assert.equal(c("bluesky", { title: null, caption: "👍🏽".repeat(300) }), null);
  assert.deepEqual(c("bluesky", { title: null, caption: "👍🏽".repeat(301) }), { field: "caption", limit: 300, length: 301 });
  assert.deepEqual(c("youtube", { title: "t".repeat(101), caption: "" }), { field: "title", limit: 100, length: 101 });
  assert.deepEqual(c("pinterest", { title: "t", caption: "d".repeat(801) }), { field: "caption", limit: 800, length: 801 });
  assert.equal(c("facebook", { title: "t", caption: "d".repeat(5000) }), null);
  assert.deepEqual(c("facebook", { title: "t", caption: "d".repeat(5001) }), { field: "caption", limit: 5000, length: 5001 });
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
  // Refused at 78 + 3; the details carry no count (other teams' activity is not the caller's to see).
  await assert.rejects(l.checkProjectYouTubeGuard(3, new Date(NOW)), (e) => e.code === "cap_reached" && JSON.stringify(e.details) === '{"scope":"project_youtube","platform":"YouTube","limit":80}');
  // Nothing new to add: never refused, whatever the count.
  await l.checkProjectYouTubeGuard(0, new Date(NOW));
});

// ---- Fix round 1: mirror the uploaders, not only the worker ----

const c = (platform, t) => withoutUnit(p().captionProblem(platform, t));

test("captionProblem reports the unit of the limit it broke", () => {
  const u = (platform, t) => p().captionProblem(platform, t)?.unit;
  assert.equal(u("x", { title: null, caption: "😀".repeat(141) }), "x_weighted");
  assert.equal(u("x", { title: null, caption: `${"a".repeat(200)} https://example.com/${"p".repeat(80)}` }), "utf16");
  assert.equal(u("bluesky", { title: null, caption: "a".repeat(301) }), "graphemes");
  assert.equal(u("youtube", { title: "t", caption: "é".repeat(2501) }), "utf8_bytes");
  assert.equal(u("instagram", { title: null, caption: "a".repeat(2201) }), "utf16");
});

test("LinkedIn publishes title + caption as one text (3000 limit on the whole), and a media title cut to 200", () => {
  assert.deepEqual(text("linkedin", "T", ""), { title: "T", caption: "T" });
  assert.deepEqual(text("linkedin", "", "D"), { title: "Clip Scheduler Upload", caption: "Clip Scheduler Upload\n\nD" });
  assert.deepEqual(text("linkedin", "T", "D", { description_override: "P" }), { title: "T", caption: "T\n\nP" });
  const long = "t".repeat(250);
  assert.deepEqual(text("linkedin", long, "D"), { title: "t".repeat(200), caption: `${long}\n\nD` });
  assert.deepEqual(c("linkedin", p().composedText({ provider: "linkedin", title: "t".repeat(1000), description: "d".repeat(1998) })), null);
  assert.deepEqual(c("linkedin", p().composedText({ provider: "linkedin", title: "t".repeat(1000), description: "d".repeat(1999) })), { field: "caption", limit: 3000, length: 3001 });
});

test("an Instagram Story publishes no caption, so its length can never be refused", () => {
  const story = p().publishedText({ provider: "instagram", title: "T", description: "d".repeat(5000), settings: { ig_type: "story" } });
  assert.deepEqual(JSON.parse(JSON.stringify(story)), { title: null, caption: "", truncated: false, will_fail: null });
  assert.equal(c("instagram", story), null);
  assert.deepEqual(text("instagram", "T", "Hi", { ig_type: "reel" }), { title: null, caption: "T\n\nHi" });
});

test("lengths count what the uploaders cut: UTF-16 units, Bluesky graphemes and bytes, YouTube description bytes", () => {
  assert.equal(c("instagram", { title: null, caption: "😀".repeat(1100) }), null);
  assert.deepEqual(c("instagram", { title: null, caption: "😀".repeat(1101) }), { field: "caption", limit: 2200, length: 2202 });
  assert.deepEqual(c("tiktok", { title: null, caption: "😀".repeat(1101) }), { field: "caption", limit: 2200, length: 2202 });
  assert.deepEqual(c("facebook", { title: "t".repeat(256), caption: "" }), { field: "title", limit: 255, length: 256 });
  assert.deepEqual(c("pinterest", { title: "😀".repeat(51), caption: "" }), { field: "title", limit: 100, length: 102 });
  assert.equal(c("youtube", { title: "t", caption: "a".repeat(5000) }), null);
  assert.deepEqual(c("youtube", { title: "t", caption: "é".repeat(2501) }), { field: "caption", limit: 5000, length: 5002 });
  const family = "👨‍👩‍👧‍👦"; // 1 grapheme, 25 UTF-8 bytes
  assert.equal(c("bluesky", { title: null, caption: family.repeat(120) }), null);
  assert.deepEqual(c("bluesky", { title: null, caption: family.repeat(121) }), { field: "caption", limit: 3000, length: 3025 });
});

test("X: a weighted count (emoji and CJK count 2, every link 23), and never more than the uploader's 280-unit cut", () => {
  assert.equal(c("x", { title: null, caption: "é".repeat(280) }), null);
  assert.equal(c("x", { title: null, caption: "😀".repeat(140) }), null);
  assert.deepEqual(c("x", { title: null, caption: "😀".repeat(141) }), { field: "caption", limit: 280, length: 282 });
  assert.deepEqual(c("x", { title: null, caption: "日".repeat(141) }), { field: "caption", limit: 280, length: 282 });
  // A short link still counts 23.
  assert.deepEqual(c("x", { title: null, caption: `${"a".repeat(258)} https://t.co` }), { field: "caption", limit: 280, length: 282 });
  assert.equal(c("x", { title: null, caption: `${"a".repeat(256)} https://t.co` }), null);
  // A long link counts 23 for X, but the uploader cuts the text at 280 UTF-16 units, so it is refused.
  assert.deepEqual(c("x", { title: null, caption: `${"a".repeat(200)} https://example.com/${"p".repeat(80)}` }), { field: "caption", limit: 280, length: 301, reason: "long_link" });
});

// What each uploader would send for a row, rebuilt from the worker and the uploader's own code
// (none of them exports its composition). Line numbers are as of this commit.
const W = "src/app/api/worker/run-scheduled/route.ts";
const uploaderSends = {
  // W:894-900 builds ttCaption; tiktokUpload.ts:95 sends post_info.title = title.slice(0, 2200).
  tiktok: (r, s) => {
    const rawTitle = s.title_override || r.title || "";
    const t = rawTitle === "Untitled Clip" ? "" : rawTitle;
    const d = s.description_override ?? r.description ?? "";
    const caption = [t, d].map((x) => (x || "").trim()).filter(Boolean).join("\n\n") || "Clip Scheduler Upload";
    return { title: null, caption: caption.slice(0, 2200) };
  },
  // W:960-972; instagramUpload.ts:92-94 sets the caption only for non-Stories, cut to 2200.
  instagram: (r, s) => {
    const story = (s.ig_type || "reel") === "story";
    const caption = `${r.title ?? ""}\n\n${r.description ?? ""}`.trim();
    return { title: null, caption: !story && caption ? caption.slice(0, 2200) : "" };
  },
  // W:1011 (and W:349); blueskyUpload.ts:471 sends text: caption uncut.
  bluesky: (r, s) => ({ title: null, caption: s.description_override || `${r.title ?? ""}\n\n${r.description ?? ""}`.trim() }),
  // W:1071-1073 cuts to 280; xUpload.ts:200 cuts again to 280.
  x: (r, s) => ({ title: null, caption: (s.description_override || `${r.title ?? ""}\n\n${r.description ?? ""}`.trim()).slice(0, 280).slice(0, 280) }),
  // W:942-943; facebookUpload.ts:83-84 cuts title to 255 and description to 5000.
  facebook: (r, s) => ({
    title: (s.title_override || r.title || "Clip Scheduler Upload").slice(0, 255),
    caption: (s.description_override ?? r.description ?? "").slice(0, 5000),
  }),
  // W:1053-1054; linkedinUpload.ts:263 commentary = title + "\n\n" + description (if any), :270 cut to 3000, :279 media title cut to 200.
  linkedin: (r, s) => {
    const title = s.title_override || r.title || "Clip Scheduler Upload";
    const description = s.description_override ?? r.description ?? "";
    return { title: title.slice(0, 200), caption: `${title}${description ? `\n\n${description}` : ""}`.slice(0, 3000) };
  },
  // W:1103-1104; pinterestUpload.ts:160-161 cuts title to 100 and description to PINTEREST_DESCRIPTION_MAX (800).
  pinterest: (r, s) => ({ title: (r.title ?? "Clip Dash Upload").slice(0, 100), caption: (s.description_override ?? r.description ?? "").slice(0, 800) }),
  // W:1133-1134; youtubeUpload.ts:155-156 sends snippet.title and description ?? "" uncut.
  youtube: (r) => ({ title: r.title ?? "Clip Scheduler Upload", caption: r.description ?? "" }),
};

const sampleRows = {
  tiktok: [{ title: "Untitled Clip", description: "Hi #fyp" }, { title_override: "Big", description_override: "" }],
  instagram: [{ title: "T", description: "Caption 😀" }, { ig_type: "story" }],
  bluesky: [{ title: "T", description: "Look https://example.com" }, { description_override: "Only this" }],
  x: [{ title: "", description: "Hi 日本 😀 https://t.co/x" }, {}],
  facebook: [{ title: null, description: "D" }, { title_override: "FB title" }],
  linkedin: [{ title: "L".repeat(250), description: "Body" }, {}],
  pinterest: [{ title: null, description: "Pin" }, { description_override: "Pin override" }],
  youtube: [{ title: "Video", description: null }, {}],
};

for (const [platform, [row, settings]] of Object.entries(sampleRows)) {
  test(`${platform}: publishedText equals what the uploader sends`, () => {
    const input = { provider: platform, title: row.title, description: row.description, settings };
    const { title, caption, truncated } = JSON.parse(JSON.stringify(p().publishedText(input)));
    assert.equal(c(platform, p().composedText(input)), null);
    assert.deepEqual({ title, caption }, uploaderSends[platform](row, settings));
    // Only the LinkedIn sample's 250-character title is cut (its media title, to 200).
    assert.equal(truncated, platform === "linkedin");
  });
}

// ---- Fix round 2 ----

const cu = (platform, t) => JSON.parse(JSON.stringify(p().captionProblem(platform, t)));

test("X weighs whole emoji sequences as 2, CJK as 2 and links as 23", () => {
  const { xWeightedLength } = p();
  assert.equal(xWeightedLength(`${"a".repeat(250)}${"❤️".repeat(10)}`), 270);
  assert.equal(cu("x", { title: null, caption: `${"a".repeat(250)}${"❤️".repeat(10)}` }), null);
  assert.equal(xWeightedLength("👨‍👩‍👧‍👦"), 2);
  assert.equal(xWeightedLength("👍🏽"), 2);
  assert.equal(xWeightedLength("日"), 2);
  assert.equal(xWeightedLength("https://t.co"), 23);
  assert.equal(xWeightedLength("see https://example.com/a/very/long/path ok"), 4 + 23 + 3);
  assert.deepEqual(cu("x", { title: null, caption: `${"a".repeat(279)}👍🏽` }), { field: "caption", limit: 280, length: 281, unit: "x_weighted" });
});

test("X: text X accepts but longer than the 280 units sent names its cause", () => {
  // 278 + 2 for X, but 289 UTF-16 units: the family emoji would be cut.
  assert.deepEqual(cu("x", { title: null, caption: `${"a".repeat(278)}👨‍👩‍👧‍👦` }), { field: "caption", limit: 280, length: 289, unit: "utf16", reason: "emoji_sequence" });
  assert.deepEqual(cu("x", { title: null, caption: `${"a".repeat(200)} https://example.com/${"p".repeat(80)}` }), { field: "caption", limit: 280, length: 301, unit: "utf16", reason: "long_link" });
});

test("YouTube counts its title in code points (the uploader does not cut it) and its description in bytes", () => {
  assert.equal(cu("youtube", { title: "😀".repeat(100), caption: "" }), null);
  assert.deepEqual(cu("youtube", { title: "😀".repeat(101), caption: "" }), { field: "title", limit: 100, length: 101, unit: "code_points" });
  assert.deepEqual(cu("youtube", { title: "t", caption: "é".repeat(2501) }), { field: "caption", limit: 5000, length: 5002, unit: "utf8_bytes" });
});

const pub = (provider, title, description, settings = {}) => JSON.parse(JSON.stringify(p().publishedText({ provider, title, description, settings })));

test("over-long website rows preview exactly what each uploader sends, flagged as truncated", () => {
  const long = (n, ch = "a") => ch.repeat(n);
  assert.deepEqual(pub("x", "", long(300)), { title: null, caption: long(280), truncated: true, will_fail: null });
  assert.deepEqual(pub("x", "", long(280)), { title: null, caption: long(280), truncated: false, will_fail: null });
  assert.deepEqual(pub("instagram", "", long(2300)), { title: null, caption: long(2200), truncated: true, will_fail: null });
  assert.deepEqual(pub("tiktok", "", long(2300)), { title: null, caption: long(2200), truncated: true, will_fail: null });
  assert.deepEqual(pub("linkedin", long(250, "t"), long(3000)), { title: long(200, "t"), caption: `${long(250, "t")}\n\n${long(3000)}`.slice(0, 3000), truncated: true, will_fail: null });
  assert.deepEqual(pub("facebook", long(300, "t"), long(6000)), { title: long(255, "t"), caption: long(5000), truncated: true, will_fail: null });
  assert.deepEqual(pub("pinterest", long(150, "t"), long(900)), { title: long(100, "t"), caption: long(800), truncated: true, will_fail: null });
  // Bluesky and YouTube are not cut by their uploaders (the platform refuses instead).
  assert.deepEqual(pub("bluesky", "", long(400)), { title: null, caption: long(400), truncated: false, will_fail: null });
  assert.deepEqual(pub("youtube", "T", long(6000)), { title: "T", caption: long(6000), truncated: false, will_fail: null });
  // The limits still see the text before the cut.
  assert.equal(cu("x", p().composedText({ provider: "x", title: "", description: long(300) })).length, 300);
  assert.deepEqual(JSON.parse(JSON.stringify(p().composedText({ provider: "facebook", title: long(300, "t"), description: "D" }))), { title: long(300, "t"), caption: "D" });
});

test("a YouTube row with an empty title cannot publish, and says why", () => {
  const empty = pub("youtube", "", "D");
  assert.equal(empty.title, "");
  assert.match(empty.will_fail, /YouTube needs a title/);
  assert.match(pub("youtube", "   ", "D").will_fail, /YouTube needs a title/);
  assert.equal(pub("youtube", null, "D").will_fail, null);
  assert.equal(pub("youtube", null, "D").title, "Clip Scheduler Upload");
});

test("caption_too_long wording stays true in every unit", () => {
  const { apiError } = loadTs("src/lib/apiV1/errors.ts");
  const msg = (d) => apiError("caption_too_long", { field: "caption", ...d }).message;
  const utf16 = msg({ platform: "Instagram", limit: 2200, length: 2202, unit: "utf16" });
  assert.match(utf16, /Instagram's caption is 2,202 long \(emoji count as 2\), and the limit is 2,200\./);
  assert.doesNotMatch(utf16, /2,202 characters/);
  assert.match(msg({ platform: "YouTube", field: "title", limit: 100, length: 101, unit: "code_points" }), /YouTube's title is 101 characters long \(some emoji count as 2\), and the limit is 100\./);
  assert.match(msg({ platform: "Bluesky", limit: 300, length: 301, unit: "graphemes" }), /Bluesky's caption is 301 characters, and the limit is 300 characters\./);
  assert.match(msg({ platform: "X", limit: 280, length: 301, unit: "utf16", reason: "long_link" }), /a long link is the cause/);
  assert.match(msg({ platform: "X", limit: 280, length: 289, unit: "utf16", reason: "emoji_sequence" }), /emoji made of several characters/);
  for (const d of [{ unit: "utf16" }, { unit: "code_points" }, { unit: "graphemes" }, { unit: "utf8_bytes" }, { unit: "x_weighted" }, { unit: "utf16", reason: "long_link" }]) {
    assert.doesNotMatch(msg({ platform: "X", limit: 1, length: 2, ...d }), /plan|pric|upgrade|subscri|billing|trial/i);
  }
});
