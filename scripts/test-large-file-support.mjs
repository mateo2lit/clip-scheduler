// Run: node --test scripts/test-large-file-support.mjs
// Large files are clipped in the browser, which needs H.264 + AAC in an MP4 or MOV. Anything else is
// refused when it is picked, with what to do instead, before a job exists and minutes count.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { largeFileProblem } from "../src/lib/aiClips/largeFileSupport.ts";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const tracks = (o = {}) => ({ videoCodec: "avc1.640028", audioCodec: "mp4a.40.2", isFragmented: false, ...o });

test("H.264 MP4 and MOV files are accepted", () => {
  assert.equal(largeFileProblem("mp4", tracks()), null);
  assert.equal(largeFileProblem("mov", tracks({ videoCodec: "avc3.64001f", audioCodec: "mp4a.40.5" })), null);
});

test("unsupported files are refused with what to do instead", () => {
  const cases = [
    ["mkv", null, /MKV.*Remux Recordings/],
    ["webm", null, /WebM.*H\.264/],
    ["other", null, /MP4 with H\.264/],
    ["mp4", null, /couldn't read/],
    ["mp4", tracks({ videoCodec: "hvc1.1.6.L153.B0" }), /HEVC.*H\.264/],
    ["mov", tracks({ videoCodec: "hev1.2.4.L120" }), /HEVC/],
    ["mp4", tracks({ videoCodec: "av01.0.08M.08" }), /H\.264/],
    ["mp4", tracks({ isFragmented: true }), /fragmented/],
    ["mov", tracks({ audioCodec: "sowt" }), /AAC/],
    ["mp4", tracks({ audioCodec: "mp4a.6b" }), /AAC/],
  ];
  for (const [container, t, expected] of cases) {
    const message = largeFileProblem(container, t);
    assert.match(message ?? "accepted", expected, container);
    assert.match(message, /No minutes were used/);
  }
});

test("the page checks the file when it is picked, before any job is created", () => {
  const page = fs.readFileSync(path.join(root, "src/app/ai-clips/page.tsx"), "utf8");
  const picked = page.slice(page.indexOf("async function handleFileSelected"), page.indexOf("function handleDrop"));
  assert.match(picked, /detectCodecCapabilities\(selectedFile, tracks\)/);
  const detect = fs.readFileSync(path.join(root, "src/lib/aiClips/codecDetect.ts"), "utf8");
  assert.match(detect, /largeFileProblem\(container, tracks\)/);
});
