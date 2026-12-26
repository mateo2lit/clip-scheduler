// Run: node --test scripts/test-upload-page-targets.mjs
// Upload page: which posts are created, which file they use, and when they may go out.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { loadTs, root } from "./harness.mjs";

const rules = loadTs("src/lib/uploadPageRules.ts");
const page = fs.readFileSync(path.join(root, "src/app/uploads/page.tsx"), "utf8").replace(/\r\n/g, "\n");
const plain = (v) => JSON.parse(JSON.stringify(v));

test("one post per platform and account, whatever repeats the selection holds", () => {
  const accounts = { youtube: ["A", "B", "A"], tiktok: ["T"], x: [] };
  const targets = rules.postTargets(["youtube", "youtube", "tiktok", "x"], (p) => accounts[p]);
  assert.deepEqual(plain(targets), [
    { platform: "youtube", accountId: "A" },
    { platform: "youtube", accountId: "B" },
    { platform: "tiktok", accountId: "T" },
    { platform: "x", accountId: null },
  ]);
});

test("a dropped connection stops nothing else, and the next try sends only what is missing", async () => {
  const targets = rules.postTargets(["youtube", "tiktok", "x"], () => ["1"]);
  const done = new Set();
  const sent = [];
  const first = await rules.createMissingPosts(targets, done, async (t) => {
    sent.push(t.platform);
    if (t.platform === "tiktok") throw new TypeError("Failed to fetch");
    return t.platform === "x" ? "refused" : null;
  });
  assert.equal(first.connectionLost, true);
  assert.deepEqual(plain(first.failures.map((f) => f.target.platform)), ["tiktok", "x"]);
  assert.equal(first.failures[0].error, rules.CONNECTION_LOST_MESSAGE);

  sent.length = 0;
  const second = await rules.createMissingPosts(targets, done, async (t) => { sent.push(t.platform); return null; });
  assert.deepEqual(sent, ["tiktok", "x"]);
  assert.equal(second.connectionLost, false);
  assert.equal(second.failures.length, 0);
});

test("after a partial failure only the failed platforms and accounts stay selected", () => {
  const left = rules.selectionAfterFailure([
    { platform: "youtube", accountId: "B" },
    { platform: "x", accountId: null },
  ]);
  assert.deepEqual(plain(left), { platforms: ["youtube", "x"], accountIds: { youtube: ["B"] } });
});

test("overlays go on the converted video, and a burn of another video is never posted", () => {
  const base = { uploadId: "u", verticalEnabled: false, verticalUploadId: null, burnStatus: "idle", burnUploadId: null, burnSourceId: null };
  assert.equal(rules.uploadIdToPost(base), "u");
  assert.equal(rules.workingUploadId({ ...base, verticalEnabled: true, verticalUploadId: "v" }), "v");
  assert.equal(rules.uploadIdToPost({ ...base, verticalEnabled: true, verticalUploadId: "v" }), "v");
  assert.equal(rules.uploadIdToPost({ ...base, burnStatus: "done", burnUploadId: "b", burnSourceId: "u" }), "b");
  assert.equal(rules.uploadIdToPost({ ...base, burnStatus: "done", burnUploadId: "b", burnSourceId: "older" }), "u");
  assert.equal(
    rules.uploadIdToPost({ ...base, verticalEnabled: true, verticalUploadId: "v", burnStatus: "done", burnUploadId: "b", burnSourceId: "v" }),
    "b"
  );
});

test("the AI tools look at the version of the video that gets posted", () => {
  const source = (v, hasFile) => plain(rules.stillsSource({ uploadId: v.uploadId, postedId: rules.uploadIdToPost(v), hasFile }));
  const base = { uploadId: "u", verticalEnabled: false, verticalUploadId: null, burnStatus: "idle", burnUploadId: null, burnSourceId: null };
  const vertical = { ...base, verticalEnabled: true, verticalUploadId: "v" };
  const burned = { ...vertical, burnStatus: "done", burnUploadId: "b", burnSourceId: "v" };

  // Unedited: the chosen file, before and after its upload finishes, with the same stills.
  assert.deepEqual(source({ ...base, uploadId: null }, true), { key: "file", from: ["file"] });
  assert.deepEqual(source(base, true), { key: "file", from: ["file"] });
  // A draft or an imported video has no file.
  assert.deepEqual(source(base, false), { key: "upload:u", from: ["upload", "preview"] });
  assert.deepEqual(source({ ...base, uploadId: null }, false), { key: "upload:", from: ["preview"] });

  for (const hasFile of [true, false]) {
    // Edited: only the edited upload, never the original file or a preview of another version.
    assert.deepEqual(source(vertical, hasFile), { key: "upload:v", from: ["upload"] });
    assert.deepEqual(source(burned, hasFile), { key: "upload:b", from: ["upload"] });
    // Redoing the overlay, or turning 9:16 off, goes back a version.
    assert.deepEqual(source({ ...burned, burnStatus: "pending", burnUploadId: null }, hasFile), source(vertical, hasFile));
    assert.deepEqual(source({ ...vertical, verticalEnabled: false }, hasFile), source(base, hasFile));
  }
});

test("a failed conversion doesn't hold up the post, and the original goes out", () => {
  assert.equal(rules.conversionRunning(true, "pending"), true);
  assert.equal(rules.conversionRunning(true, "processing"), true);
  assert.equal(rules.conversionRunning(true, "failed"), false);
  assert.equal(rules.conversionRunning(true, "done"), false);
  assert.equal(rules.workingUploadId({ uploadId: "u", verticalEnabled: true, verticalUploadId: null }), "u");
});

test("only frames captured by the page count as automatic thumbnails", () => {
  assert.equal(rules.isAutoThumbnailPath("team/thumbnails/1700000000000-auto.jpg"), true);
  assert.equal(rules.isAutoThumbnailPath("team/thumbnails/1700000000000-custom-auto.jpg"), false);
  assert.equal(rules.isAutoThumbnailPath(null), false);
});

test("times more than a minute in the past are blocked", () => {
  const now = new Date("2026-12-25T10:00:30").getTime();
  assert.equal(rules.isPastLocalTime("2026-12-25T10:00", now), false);
  assert.equal(rules.isPastLocalTime("2026-12-25T09:45", now), true);
  assert.equal(rules.isPastLocalTime("2026-12-26T09:45", now), false);
});

test("the page uses these rules", () => {
  assert.match(page, /setSelectedPlatforms\(uniqueValues\(draftPosts\.map/);
  assert.match(page, /const targets = postTargets\(platformsToSchedule, accountsFor\)/);
  assert.match(page, /createMissingPosts\(targets, attempt\.done, createPost\)/);
  assert.match(page, /const postedUploadId = uploadIdToPost\(\{/);
  assert.match(page, /body\.upload_id = postedUploadId;/);
  assert.match(page, /stillsSource\(\{ uploadId: lastUploadId, postedId: postedUploadId, hasFile: file !== null \}\)/);
  assert.match(page, /uploadId=\{workingUploadId\(/);
  assert.match(page, /if \(!isTextPost && conversionRunning\(verticalEnabled, conversionStatus\)\)/);
  assert.match(page, /isPastLocalTime\(scheduledForLocal, Date\.now\(\)\)/);
  assert.match(page, /if \(!isTextPost && thumbnail && uploadedThumbnail\.current !== thumbnail\)/);
});

test("every way to move on to another video clears the previous one's results", () => {
  const fn = (name) => page.split(`function ${name}(`)[1].split("\n  }\n")[0];
  for (const setter of [
    "setLastUploadId(null)", "setRenderJobId(null)", "setLastThumbnailPath(null)", "setThumbnail(null)",
    "setVerticalUploadId(null)", "setConversionJobId(null)", 'setConversionStatus("idle")',
    "setBurnJobId(null)", 'setBurnStatus("idle")', "setBurnUploadId(null)", "setBurnSourceId(null)",
    "scheduleAttempt.current = null",
  ]) assert.ok(fn("clearVideoState").includes(setter), setter);
  assert.ok(fn("clearFileAndPreview").includes("clearVideoState()"));
  assert.ok(fn("resetUpload").includes("clearFileAndPreview()"));
  assert.ok(fn("doUpload").includes("clearVideoState()"));
  assert.match(page, /onImported=\{async [^]*?clearFileAndPreview\(\);\n\s*setLastUploadId\(uploadId\)/);
});

test("a clip title from the address bar is used as it is, so a % in it is fine", () => {
  assert.equal(new URLSearchParams(new URLSearchParams({ title: "Why 90% of streamers quit" }).toString()).get("title"), "Why 90% of streamers quit");
  assert.match(page, /if \(preloadTitle\) setTitle\(preloadTitle\);/);
  assert.doesNotMatch(page, /decodeURIComponent\(preloadTitle\)/);
});
