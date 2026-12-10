// Run: node --test scripts/test-video-probe.mjs
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { loadTs, root } from "./harness.mjs";

const require = createRequire(import.meta.url);
const probe = () => loadTs("src/lib/services/videoProbe.ts", { mocks: { mp4box: require("mp4box") } });
const demo = new Uint8Array(fs.readFileSync(path.join(root, "public/clipdash-demo.mp4")));
const ranged = (bytes) => async (start, end) => bytes.slice(start, end + 1);

test("sniff: ftyp at byte 4 is MP4/MOV/M4V, EBML is WebM/MKV, anything else is not a video", () => {
  const p = probe();
  assert.equal(p.sniffContainer(demo.slice(0, 64)), "mp4");
  assert.equal(p.sniffContainer(new Uint8Array([0x1a, 0x45, 0xdf, 0xa3, 0, 0, 0, 0])), "webm");
  assert.equal(p.sniffContainer(new TextEncoder().encode("hello, this is a text file")), null);
  assert.equal(p.sniffContainer(new Uint8Array([0, 0, 0])), null);
});

test("probe reads duration and size from a fast-start MP4", async () => {
  const out = await probe().probeMp4(demo.length, ranged(demo));
  assert.deepEqual(JSON.parse(JSON.stringify(out)), { duration_seconds: 8, width: 1080, height: 1920 });
});

test("probe finds moov at the end of the file through the tail range", async () => {
  const b = Buffer.from(demo);
  const moovAtEnd = new Uint8Array(Buffer.concat([b.subarray(0, 32), b.subarray(10093), b.subarray(32, 32 + 10053)]));
  const out = await probe().probeMp4(moovAtEnd.length, ranged(moovAtEnd), { headBytes: 4096, tailBytes: 16384 });
  assert.equal(out.duration_seconds, 8);
});

test("probe gives nulls instead of throwing on garbage", async () => {
  const junk = new Uint8Array(5000).fill(7);
  assert.deepEqual(JSON.parse(JSON.stringify(await probe().probeMp4(junk.length, ranged(junk), { timeoutMs: 200 }))), { duration_seconds: null, width: null, height: null });
});
