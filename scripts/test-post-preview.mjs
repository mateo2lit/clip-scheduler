// Run: node --test scripts/test-post-preview.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { loadTs } from "./harness.mjs";
import { makeDb, loadService, T, NOW, HOUR, iso, id } from "./apiFixtures.mjs";
import { cleanYouTubeText, joinCaption, publishableTitle } from "../src/lib/postingRules.ts";
import { shortenForBluesky } from "../src/lib/blueskyCaption.ts";

const plain = (x) => JSON.parse(JSON.stringify(x));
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
  assert.deepEqual(text("tiktok", "", ""), { title: null, caption: "" });
  assert.deepEqual(text("tiktok", "T", "D", { title_override: "O", description_override: "P" }), { title: null, caption: "O\n\nP" });
});

test("Instagram, Bluesky and X put a title in front of the caption; an override wins on Bluesky and X", () => {
  assert.deepEqual(text("instagram", "", "Hi"), { title: null, caption: "Hi" });
  assert.deepEqual(text("instagram", "T", "Hi"), { title: null, caption: "T\n\nHi" });
  assert.deepEqual(text("bluesky", "T", "Hi", { description_override: "O" }), { title: null, caption: "O" });
  assert.deepEqual(text("x", "", "Hi"), { title: null, caption: "Hi" });
});

test("Facebook, LinkedIn, YouTube and Pinterest send a title and a description", () => {
  // Without a title none is sent: the placeholder is never published.
  assert.deepEqual(text("facebook", null, "D"), { title: "", caption: "D" });
  assert.deepEqual(text("facebook", "Untitled Clip", "D"), { title: "", caption: "D" });
  assert.deepEqual(text("linkedin", "T", "D", { title_override: "O" }), { title: "O", caption: "O\n\nD" });
  assert.deepEqual(text("youtube", "T", "D"), { title: "T", caption: "D" });
  assert.deepEqual(text("pinterest", null, "D", { description_override: "P" }), { title: "", caption: "P" });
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

// ---- YouTube's daily limits ----

const youtubeRows = (n, over = {}, from = 700) => Array.from({ length: n }, (_, i) => ({ id: id(from + i), team_id: T.otherTeam, provider: "youtube", source: "api",
  status: "scheduled", scheduled_for: iso(NOW), created_at: iso(NOW - 400 * HOUR), ...over }));
const youtubeCheck = (rows, at = [new Date(NOW)], opts = {}) =>
  loadService("src/lib/services/limits.ts", makeDb({ scheduled_posts: rows })).checkYouTubeLimits(T.team, at, { drafts: false, ...opts });
const capped = (scope) => (e) => e.code === "cap_reached" && e.details.scope === scope;

test("YouTube through the API: 40 a day for all teams, 5 a day per team, and it stops when everything together reaches 90", async () => {
  const l = loadService("src/lib/services/limits.ts", makeDb());
  assert.deepEqual(plain(l.YOUTUBE_DAILY_LIMITS), { connector: 40, connector_team: 5, all_sources: 90 });
  await youtubeCheck(youtubeRows(39));
  await assert.rejects(youtubeCheck(youtubeRows(40)), capped("project_youtube"));
  await youtubeCheck(youtubeRows(4, { team_id: T.team }));
  await assert.rejects(youtubeCheck(youtubeRows(5, { team_id: T.team })), capped("team_youtube"));
  await assert.rejects(youtubeCheck(youtubeRows(4, { team_id: T.team }), [new Date(NOW), new Date(NOW + HOUR)]), capped("team_youtube"), "posts approved together count together");
  // The website's uploads use the same allowance.
  const site = (n) => youtubeRows(n, { source: "web", status: "posted", posted_at: iso(NOW - HOUR), scheduled_for: iso(NOW - 48 * HOUR) });
  await youtubeCheck(site(89));
  await assert.rejects(youtubeCheck(site(90)), capped("project_youtube"));
});

test("only real uploads use the shared allowance: never a draft, a failed upload only if YouTube took the video", async () => {
  await youtubeCheck([
    ...youtubeRows(60, { status: "pending_approval" }, 700), ...youtubeRows(60, { status: "failed", ig_container_id: null }, 800),
    ...youtubeRows(60, { status: "draft" }, 900), ...youtubeRows(60, { provider: "tiktok" }, 1000),
  ]);
  await assert.rejects(youtubeCheck([...youtubeRows(30), ...youtubeRows(10, { status: "failed", ig_container_id: "vid" }, 800)]), capped("project_youtube"));
  // The team's own drafts count for its own limit when another is made, not when one is approved.
  const drafts = youtubeRows(5, { team_id: T.team, status: "pending_approval" });
  await assert.rejects(youtubeCheck(drafts, undefined, { drafts: true }), capped("team_youtube"));
  await youtubeCheck(drafts, undefined, { drafts: false });
  await youtubeCheck(drafts, undefined, { drafts: true, excludePostIds: [drafts[0].id] });
  await youtubeCheck([], []); // nothing to add
});

test("the shared refusal says nothing about how much is used or by whom", async () => {
  await assert.rejects(youtubeCheck(youtubeRows(40)), (e) => {
    assert.deepEqual(plain(e.details), { scope: "project_youtube", platform: "YouTube", day: "2026-12-09" });
    return !/\b\d{1,3} (YouTube|posts)|\b(40|90|100)\b|customer|\bother/i.test(e.message);
  });
});

test("YouTube's day runs from midnight to midnight Pacific, also when the clocks change", async () => {
  const { pacificDay } = await import("../src/lib/postingRules.ts");
  const day = (at) => { const d = pacificDay(Date.parse(at)); return [iso(d.start), iso(d.end), d.date]; };
  assert.deepEqual(day("2026-12-09T12:00:00Z"), ["2026-12-09T08:00:00.000Z", "2026-12-10T08:00:00.000Z", "2026-12-09"]);
  assert.deepEqual(day("2026-12-09T07:59:59.999Z"), ["2026-12-08T08:00:00.000Z", "2026-12-09T08:00:00.000Z", "2026-12-08"]);
  assert.deepEqual(day("2026-12-09T08:00:00Z"), ["2026-12-09T08:00:00.000Z", "2026-12-10T08:00:00.000Z", "2026-12-09"]);
  // Spring forward (23 hours) and fall back (25 hours), from both ends of the day.
  for (const at of ["2027-03-14T08:00:00Z", "2027-03-15T06:59:59Z"]) assert.deepEqual(day(at), ["2027-03-14T08:00:00.000Z", "2027-03-15T07:00:00.000Z", "2027-03-14"]);
  for (const at of ["2027-11-07T07:00:00Z", "2027-11-08T07:59:59Z"]) assert.deepEqual(day(at), ["2027-11-07T07:00:00.000Z", "2027-11-08T08:00:00.000Z", "2027-11-07"]);
  assert.deepEqual(day("2027-03-13T12:00:00Z").slice(1), ["2027-03-14T08:00:00.000Z", "2027-03-13"]);
  // The day after counts on its own.
  await youtubeCheck(youtubeRows(40), [new Date("2026-12-10T08:00:00Z")]);
  await assert.rejects(youtubeCheck(youtubeRows(40), [new Date("2026-12-10T07:59:59Z")]), capped("project_youtube"));
});

// ---- Fix round 1: mirror the uploaders, not only the worker ----

const c = (platform, t) => withoutUnit(p().captionProblem(platform, t));

test("captionProblem reports the unit of the limit it broke", () => {
  const u = (platform, t) => p().captionProblem(platform, t)?.unit;
  assert.equal(u("x", { title: null, caption: "😀".repeat(141) }), "x_weighted");
  assert.equal(u("bluesky", { title: null, caption: "a".repeat(301) }), "graphemes");
  assert.equal(u("youtube", { title: "t", caption: "é".repeat(2501) }), "utf8_bytes");
  assert.equal(u("instagram", { title: null, caption: "a".repeat(2201) }), "utf16");
});

test("LinkedIn publishes title + caption as one text (3000 limit on the whole), and a media title cut to 200", () => {
  assert.deepEqual(text("linkedin", "T", ""), { title: "T", caption: "T" });
  assert.deepEqual(text("linkedin", "", "D"), { title: "", caption: "D" });
  assert.deepEqual(text("linkedin", "", ""), { title: "New video", caption: "New video" });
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

test("X: a weighted count (emoji and CJK count 2, every link 23)", () => {
  assert.equal(c("x", { title: null, caption: "é".repeat(280) }), null);
  assert.equal(c("x", { title: null, caption: "😀".repeat(140) }), null);
  assert.deepEqual(c("x", { title: null, caption: "😀".repeat(141) }), { field: "caption", limit: 280, length: 282 });
  assert.deepEqual(c("x", { title: null, caption: "日".repeat(141) }), { field: "caption", limit: 280, length: 282 });
  // A short link still counts 23.
  assert.deepEqual(c("x", { title: null, caption: `${"a".repeat(258)} https://t.co` }), { field: "caption", limit: 280, length: 282 });
  assert.equal(c("x", { title: null, caption: `${"a".repeat(256)} https://t.co` }), null);
  // A long link counts 23 too: the uploader sends what X accepts, uncut.
  assert.equal(c("x", { title: null, caption: `${"a".repeat(200)} https://example.com/${"p".repeat(80)}` }), null);
});

// What each uploader would send for a row, rebuilt from the worker (runWorker in
// src/app/api/worker/run-scheduled/route.ts) and the uploader's own code: none exports its composition.
const { shortenForX } = loadTs("src/lib/captionText.ts");
const uploaderSends = {
  // tiktokUpload.ts sends post_info.title = title.slice(0, 2200), or no title at all.
  tiktok: (r, s) => ({ title: null, caption: joinCaption(s.title_override || r.title, s.description_override ?? r.description).slice(0, 2200) }),
  // instagramUpload.ts sets the caption only for non-Stories, cut to 2200.
  instagram: (r, s) => ({ title: null, caption: (s.ig_type || "reel") === "story" ? "" : joinCaption(r.title, r.description).slice(0, 2200) }),
  bluesky: (r, s) => ({ title: null, caption: shortenForBluesky(s.description_override || joinCaption(r.title, r.description)) }),
  x: (r, s) => ({ title: null, caption: shortenForX(s.description_override || joinCaption(r.title, r.description)) }),
  // facebookUpload.ts cuts the title to 255 (left out when empty) and the description to 5000.
  facebook: (r, s) => ({
    title: (s.title_override || publishableTitle(r.title)).slice(0, 255),
    caption: (s.description_override ?? r.description ?? "").slice(0, 5000),
  }),
  // linkedinUpload.ts: commentary = title and description joined, cut to 3000; the media title cut to 200.
  linkedin: (r, s) => {
    const description = s.description_override ?? r.description ?? "";
    const title = s.title_override || publishableTitle(r.title) || (description ? "" : "New video");
    return { title: title.slice(0, 200), caption: [title, description].filter(Boolean).join("\n\n").slice(0, 3000) };
  },
  // pinterestUpload.ts cuts the title to 100 and the description to PINTEREST_DESCRIPTION_MAX (800).
  pinterest: (r, s) => ({ title: publishableTitle(r.title).slice(0, 100), caption: (s.description_override ?? r.description ?? "").slice(0, 800) }),
  youtube: (r) => {
    const { title, description } = cleanYouTubeText(r.title || "Untitled Clip", r.description ?? "");
    return { title, caption: description };
  },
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
  const { xWeightedLength } = loadTs("src/lib/captionText.ts");
  assert.equal(xWeightedLength(`${"a".repeat(250)}${"❤️".repeat(10)}`), 270);
  assert.equal(cu("x", { title: null, caption: `${"a".repeat(250)}${"❤️".repeat(10)}` }), null);
  assert.equal(xWeightedLength("👨‍👩‍👧‍👦"), 2);
  assert.equal(xWeightedLength("👍🏽"), 2);
  assert.equal(xWeightedLength("日"), 2);
  assert.equal(xWeightedLength("https://t.co"), 23);
  assert.equal(xWeightedLength("see https://example.com/a/very/long/path ok"), 4 + 23 + 3);
  assert.deepEqual(cu("x", { title: null, caption: `${"a".repeat(279)}👍🏽` }), { field: "caption", limit: 280, length: 281, unit: "x_weighted" });
});

test("YouTube counts its title in code points and its description in bytes", () => {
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
  // Bluesky and YouTube text ends in an ellipsis where it is cut.
  assert.deepEqual(pub("bluesky", "", long(400)), { title: null, caption: `${long(299)}…`, truncated: true, will_fail: null });
  assert.deepEqual(pub("youtube", "T", long(6000)), { title: "T", caption: `${long(4997)}…`, truncated: true, will_fail: null });
  assert.deepEqual(pub("youtube", "a <b>", "c"), { title: "a ‹b›", caption: "c", truncated: true, will_fail: null });
  // The limits still see the text before the cut.
  assert.equal(cu("x", p().composedText({ provider: "x", title: "", description: long(300) })).length, 300);
  assert.deepEqual(JSON.parse(JSON.stringify(p().composedText({ provider: "facebook", title: long(300, "t"), description: "D" }))), { title: long(300, "t"), caption: "D" });
});

test("a YouTube row with a blank title cannot publish, and says why; without one the worker's placeholder goes out", () => {
  assert.match(pub("youtube", "   ", "D").will_fail, /YouTube needs a title/);
  for (const none of ["", null]) {
    assert.equal(pub("youtube", none, "D").will_fail, null);
    assert.equal(pub("youtube", none, "D").title, "Untitled Clip");
  }
});

test("caption_too_long wording stays true in every unit", () => {
  const { apiError } = loadTs("src/lib/apiV1/errors.ts");
  const msg = (d) => apiError("caption_too_long", { field: "caption", ...d }).message;
  const utf16 = msg({ platform: "Instagram", limit: 2200, length: 2202, unit: "utf16" });
  assert.match(utf16, /Instagram's caption is 2,202 long \(emoji count as 2\), and the limit is 2,200\./);
  assert.doesNotMatch(utf16, /2,202 characters/);
  assert.match(msg({ platform: "YouTube", field: "title", limit: 100, length: 101, unit: "code_points" }), /YouTube's title is 101 characters long \(some emoji count as 2\), and the limit is 100\./);
  assert.match(msg({ platform: "Bluesky", limit: 300, length: 301, unit: "graphemes" }), /Bluesky's caption is 301 characters, and the limit is 300 characters\./);
  for (const d of [{ unit: "utf16" }, { unit: "code_points" }, { unit: "graphemes" }, { unit: "utf8_bytes" }, { unit: "x_weighted" }]) {
    assert.doesNotMatch(msg({ platform: "X", limit: 1, length: 2, ...d }), /plan|pric|upgrade|subscri|billing|trial/i);
  }
});
