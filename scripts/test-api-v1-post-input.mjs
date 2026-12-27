// Run: node --test scripts/test-api-v1-post-input.mjs
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { loadTs, root, nextServer } from "./harness.mjs";
import { A, UP, NOW, HOUR } from "./apiFixtures.mjs";

const schemas = () => loadTs("src/lib/apiV1/schemas.ts");
const settings = () => loadTs("src/lib/apiV1/platformSettings.ts");
const schedule = () => loadTs("src/lib/apiV1/schedule.ts", { mocks: { "next/server": nextServer } });
const body = (over = {}) => ({ upload_id: UP.ready, caption: "Hello", targets: [{ account_id: A.bsky }], schedule: { type: "now" }, ...over });
const issues = (r) => r.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`);

test("a minimal body parses; the API cannot create drafts or set a status", () => {
  const { CreatePostBody } = schemas();
  assert.equal(CreatePostBody.safeParse(body()).success, true);
  assert.equal(CreatePostBody.safeParse(body({ status: "draft" })).success, false);
  const r = CreatePostBody.safeParse(body({ schedule: { type: "draft" } }));
  assert.match(issues(r).join(" | "), /cannot create drafts/);
});

test("no offset: refused, and the message shows both accepted forms", () => {
  const r = schemas().CreatePostBody.safeParse(body({ schedule: { type: "at", at: "2026-12-10T15:00:00" } }));
  assert.equal(r.success, false);
  assert.match(issues(r)[0], /^schedule\.at: must be an ISO-8601 time with a UTC offset, for example 2026-12-10T15:00:00Z or 2026-12-10T10:00:00-05:00$/);
  for (const ok of ["2026-12-10T15:00:00Z", "2026-12-10T10:00:00-05:00", "2026-12-10T15:00:00.000+00:00"]) {
    assert.equal(schemas().CreatePostBody.safeParse(body({ schedule: { type: "at", at: ok } })).success, true, ok);
  }
});

test("duplicate account ids in one call are refused at the second one", () => {
  const r = schemas().CreatePostBody.safeParse(body({ targets: [{ account_id: A.x1 }, { account_id: A.x1 }] }));
  assert.deepEqual(issues(r), ["targets.1.account_id: is listed twice; give each account once"]);
  assert.equal(schemas().CreatePostBody.safeParse(body({ targets: [] })).success, false);
});

test("past: more than 60 s ago is refused with a pointer to type now; within 60 s is accepted", () => {
  const s = schedule();
  assert.throws(() => s.resolveScheduleTime({ type: "at", at: new Date(NOW - 61_000).toISOString() }, NOW),
    (e) => e.code === "validation_failed" && e.details.issues[0].path === "schedule.at" && /is in the past\. Use \{"type":"now"\}/.test(e.message));
  assert.equal(s.resolveScheduleTime({ type: "at", at: new Date(NOW - 30_000).toISOString() }, NOW).getTime(), NOW - 30_000);
  assert.equal(s.resolveScheduleTime({ type: "now" }, NOW).getTime(), NOW);
  assert.throws(() => s.resolveScheduleTime({ type: "at", at: new Date(NOW + 366 * 24 * HOUR).toISOString() }, NOW), /more than a year ahead/);
});

test("TikTok choices in settings get their own code, listing every offending key", () => {
  const out = JSON.parse(JSON.stringify(settings().checkTargetSettings("tiktok", { privacy_level: "PUBLIC_TO_EVERYONE", allow_comments: true, cover_timestamp_ms: 10 })));
  assert.deepEqual(out, { ok: false, code: "tiktok_choices_made_at_approval", fields: ["privacy_level", "allow_comments"] });
  assert.equal(settings().checkTargetSettings("tiktok", { cover_timestamp_ms: 1500 }).ok, true);
});

test("unknown keys and bad values are refused per platform", () => {
  const s = settings();
  const bad = (platform, value) => JSON.parse(JSON.stringify(s.checkTargetSettings(platform, value)));
  assert.equal(bad("youtube", { monetize: true }).code, "validation_failed");
  assert.equal(bad("facebook", { title_override: "x" }).code, "validation_failed");
  assert.equal(bad("x", { reply_settings: "everyone" }).code, "validation_failed");
  assert.equal(bad("pinterest", { board_id: "abc" }).issues[0].path, "board_id");
  assert.equal(s.checkTargetSettings("youtube", { privacy_status: "unlisted", category: "gaming", tags: ["a", "b"] }).ok, true);
  assert.equal(s.checkTargetSettings("bluesky", undefined).ok, true);
});

test("YouTube categories match CATEGORY_IDS in youtubeUpload.ts", () => {
  const src = fs.readFileSync(path.join(root, "src/lib/youtubeUpload.ts"), "utf8");
  const block = /CATEGORY_IDS: Record<string, string> = \{([\s\S]*?)\};/.exec(src)[1];
  const keys = [...block.matchAll(/^\s*(\w+):/gm)].map((m) => m[1]);
  assert.deepEqual([...settings().YOUTUBE_CATEGORIES], keys);
});

// ── Fix round 1 ──
test("TikTok approval-page names (commercial, brand_*, consents) are refused with the TikTok code too", () => {
  const s = settings();
  const raw = { commercial: true, brand_organic: true, brand_content: false, music_consent: true, rights_consent: true, cover_timestamp_ms: 0 };
  const out = JSON.parse(JSON.stringify(s.checkTargetSettings("tiktok", raw)));
  assert.deepEqual(out, { ok: false, code: "tiktok_choices_made_at_approval", fields: ["commercial", "brand_organic", "brand_content", "music_consent", "rights_consent"] });
  for (const k of ["privacy_level", "allow_comments", "allow_duet", "allow_stitch", "brand_organic_toggle", "brand_content_toggle", "commercial", "brand_organic", "brand_content", "music_consent", "rights_consent"]) {
    assert.ok(s.TIKTOK_APPROVAL_ONLY_KEYS.includes(k), k);
  }
});

test("YouTube translations (localizations, default_language) are refused with a plain message", () => {
  const s = settings();
  const message = "Translated titles and descriptions can't be set through the API yet.";
  const out = JSON.parse(JSON.stringify(s.checkTargetSettings("youtube", { category: "gaming", default_language: "en", localizations: [{ language: "es", title: "Hola" }] })));
  assert.deepEqual(out, { ok: false, code: "validation_failed", issues: [{ path: "default_language", message }, { path: "localizations", message }] });
  assert.deepEqual(JSON.parse(JSON.stringify(s.checkTargetSettings("youtube", { localizations: [] }))).issues, [{ path: "localizations", message }]);
  assert.equal(s.PLATFORM_SETTINGS.youtube.shape.localizations, undefined, "not advertised in the schema");
  assert.equal(s.PLATFORM_SETTINGS.youtube.shape.default_language, undefined);
});

test("Pinterest numeric ids are at most 32 digits", () => {
  const s = settings();
  assert.equal(s.checkTargetSettings("pinterest", { board_id: "1".repeat(32), board_section_id: "2".repeat(32) }).ok, true);
  const out = JSON.parse(JSON.stringify(s.checkTargetSettings("pinterest", { board_id: "1".repeat(33), board_section_id: "2".repeat(33) })));
  assert.deepEqual(out.issues.map((i) => i.path), ["board_id", "board_section_id"]);
});
