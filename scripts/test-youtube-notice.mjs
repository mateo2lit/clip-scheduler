// Run: node --test scripts/test-youtube-notice.mjs
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { root } from "./harness.mjs";
// Imported natively: the module must stay import-free, erasable TypeScript.
import { isMobileDevice, youtubeNoticeButton, youtubeUploadNotice } from "../src/lib/youtubeNotice.ts";

const read = (rel) => fs.readFileSync(path.join(root, rel), "utf8");
const whole = (mobile) => { const n = youtubeUploadNotice(mobile); return n.before + n.url + n.after; };

test("the YouTube upload notice is YouTube's own sentence, with the address for the device", () => {
  // Copied from https://developers.google.com/youtube/terms/api-services-terms-of-service (9.1), 2026-12-27.
  const official = (url) => `By clicking 'upload,' you certify that the content you are uploading complies with the YouTube Terms of Service (including the YouTube Community Guidelines) at ${url}. Please be sure not to violate others' copyright or privacy rights.`;
  assert.equal(whole(false), official("https://www.youtube.com/t/terms"));
  assert.equal(whole(true), official("http://m.youtube.com/terms"));
  assert.equal(youtubeNoticeButton("Approve and schedule"), "Here, 'upload' means \"Approve and schedule\".");
});

test("phones and tablets get the mobile address", () => {
  assert.equal(isMobileDevice("Mozilla/5.0 (iPhone; CPU iPhone OS 19_0 like Mac OS X)"), true);
  assert.equal(isMobileDevice("Mozilla/5.0 (Linux; Android 16; Pixel 10) Mobile Safari"), true);
  assert.equal(isMobileDevice("Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/140"), false);
});

test("the notice sits with the button that uploads: composer and approval page, only when YouTube is included", () => {
  const composer = read("src/app/uploads/page.tsx");
  assert.match(composer, /selectedPlatforms\.includes\("youtube"\) && \(\s*<YouTubeUploadNotice/);
  const bar = composer.slice(composer.indexOf("{/* Action Buttons */}"));
  assert.ok(bar.indexOf("<YouTubeUploadNotice") > 0 && bar.indexOf("<YouTubeUploadNotice") < bar.indexOf("handleSchedule(false)"), "in the bar with the publish button");
  const approval = read("src/app/approve/[groupId]/page.tsx");
  assert.match(approval, /included\.some\(\(r\) => r\.platform === "youtube"\) && <YouTubeUploadNotice buttonLabel=\{APPROVE_LABEL\} \/>\}\s*<div[^>]*>\s*<button\s+type="button"\s+onClick=\{\(\) => void approve\(\)\}/, "right above Approve");
});
