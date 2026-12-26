// Run: node --test scripts/test-caption-limits.mjs
// Captions and files a platform would refuse are caught on the upload page, before scheduling.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { loadTs, root } from "./harness.mjs";

const captions = loadTs("src/lib/captionText.ts");
const limits = loadTs("src/lib/mediaLimits.ts");
const { storageFileName } = loadTs("src/lib/browserUpload.ts");
const page = fs.readFileSync(path.join(root, "src/app/uploads/page.tsx"), "utf8");

const input = (over = {}) => ({ title: "Title", description: "", hashtags: [], titleOverrides: {}, descriptionOverrides: {}, ...over });

test("the Bluesky limit counts the title and hashtags, in visible characters", () => {
  // "Title" + blank line = 7 characters.
  assert.equal(captions.videoCaptionProblem(["bluesky"], input({ description: "a".repeat(293) })), null);
  assert.match(captions.videoCaptionProblem(["bluesky"], input({ description: "a".repeat(294) })), /300 characters.*This one is 301/);
  assert.match(captions.videoCaptionProblem(["bluesky"], input({ description: "a".repeat(290), hashtags: ["fun"] })), /Bluesky/);
  assert.equal(captions.videoCaptionProblem(["bluesky"], input({ description: "e\u0301".repeat(293) })), null);
  assert.equal(captions.videoCaptionProblem(["tiktok"], input({ description: "a".repeat(900) })), null);
});

test("a custom Bluesky caption replaces the title and description but still gets the hashtags", () => {
  const custom = (n, hashtags = []) => input({ description: "a".repeat(900), descriptionOverrides: { bluesky: "b".repeat(n) }, hashtags });
  assert.equal(captions.videoCaptionProblem(["bluesky"], custom(300)), null);
  assert.match(captions.videoCaptionProblem(["bluesky"], custom(300, ["x"])), /This one is 304/);
});

test("text posts to Bluesky count their hashtags too", () => {
  assert.equal(captions.textPostProblem(["bluesky"], "a".repeat(300), {}, []), null);
  assert.match(captions.textPostProblem(["bluesky"], "a".repeat(299), {}, ["ab"]), /This one is 304/);
  assert.equal(captions.textPostProblem(["bluesky"], "a".repeat(900), { bluesky: "short" }, ["ab"]), null);
});

test("titles and descriptions YouTube refuses are caught", () => {
  assert.equal(captions.videoCaptionProblem(["youtube"], input({ title: "a".repeat(100) })), null);
  assert.match(captions.videoCaptionProblem(["youtube"], input({ title: "a".repeat(101) })), /100 characters/);
  assert.match(captions.videoCaptionProblem(["youtube"], input({ title: "I <3 this" })), /< or >/);
  assert.match(captions.videoCaptionProblem(["youtube"], input({ description: "é".repeat(2501) })), /too long for YouTube/);
  assert.equal(captions.videoCaptionProblem(["youtube"], input({ title: "a".repeat(101), titleOverrides: { youtube: "ok" } })), null);
});

test("Instagram: Reels up to 300 MB and 15 minutes, Stories up to 100 MB and 60 seconds, both from 3 seconds", () => {
  const warn = (igType, mb, sec) => limits.mediaWarnings({ platforms: ["instagram"], sizeBytes: mb * 1e6, durationSec: sec, igType }).length;
  assert.equal(warn("reel", 299, 899), 0);
  assert.equal(warn("reel", 600, 60), 1);
  assert.equal(warn("reel", 50, 1000), 1);
  assert.equal(warn("reel", 50, 1), 1);
  assert.equal(warn("story", 99, 60), 0);
  assert.equal(warn("story", 150, 90), 2);
  assert.equal(limits.PLATFORM_SIZE_LIMITS.instagram.label, "300 MB");
  assert.equal(limits.mediaWarnings({ platforms: ["instagram", "x"], sizeBytes: null, durationSec: null, igType: "reel" }).length, 0);
});

test("stored file names use only characters storage accepts and keep their extension", () => {
  assert.equal(storageFileName("INSANE clutch [ranked].mp4"), "INSANE_clutch_ranked.mp4");
  assert.equal(storageFileName("día #1 🎮 100%.mov"), "dia_1_100.mov");
  assert.equal(storageFileName("🎮.mp4"), "file.mp4");
  assert.equal(storageFileName("a..b.mp4"), "a.b.mp4");
  for (const name of ["日本語.webm", "x".repeat(300) + ".mp4"]) assert.match(storageFileName(name), /^[A-Za-z0-9._-]{1,90}$/);
});

test("the page blocks scheduling on a caption problem and shows the media warnings", () => {
  assert.match(page, /if \(!asDraft && captionProblem\)/);
  assert.match(page, /mediaWarnings\(\{/);
  assert.match(page, /storageFileName\(file\.name\)/);
});
