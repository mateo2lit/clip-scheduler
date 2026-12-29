// Run: node --test scripts/test-chunk-plan.mjs
// Large AI Clips files: chunk length grows with the video, so a long one doesn't become hundreds of
// transcription jobs, and every chunk still fits in one upload request.
import test from "node:test";
import assert from "node:assert/strict";
import { chunkSecondsFor, MAX_CHUNK_BYTES } from "../src/lib/aiClips/chunkPlan.ts";
import { aacChunksFromSamples } from "../src/lib/aiClips/aacChunks.ts";
import { mergeChunkTranscripts } from "../src/lib/aiClipsTranscriptMerge.ts";

const AAC = { profile: 1, freqIndex: 4, channelConfig: 2 };

/** Synthetic constant-rate frames. Each AAC frame must fit a 13-bit ADTS length. */
const frames = (seconds, bytes, fps = 1) =>
  Array.from({ length: seconds * fps }, (_, i) => ({ offset: i * bytes, size: bytes, dts: i, duration: 1, timescale: fps }));

async function chunk(samples, seconds, maxBytes) {
  const out = [];
  const read = async (start, end) => new Uint8Array(end - start);
  for await (const c of aacChunksFromSamples(samples, AAC, read, seconds, maxBytes)) {
    out.push({ index: c.index, startSec: c.startSec, endSec: c.endSec, bytes: c.parts.reduce((n, p) => n + p.length, 0) });
  }
  return out;
}

test("chunks stay short for short videos and grow with long ones", () => {
  assert.equal(chunkSecondsFor(20 * 60), 30);
  assert.equal(chunkSecondsFor(60 * 60), 30);
  assert.equal(chunkSecondsFor(2 * 3600), 60);
  assert.equal(chunkSecondsFor(5 * 3600), 100);
  assert.equal(chunkSecondsFor(0), 30);
  assert.equal(chunkSecondsFor(NaN), 30);
});

test("the longest video a month's minutes allow stays well under 256 chunks", () => {
  for (let hours = 0.5; hours <= 5; hours += 0.5) {
    const chunks = Math.ceil((hours * 3600) / chunkSecondsFor(hours * 3600));
    assert.ok(chunks <= 180, `${hours} h -> ${chunks} chunks`);
  }
});

test("a chunk ends early rather than pass the upload size limit, with no audio lost", async () => {
  const out = await chunk(frames(300, 2_000, 40), 100, MAX_CHUNK_BYTES);
  assert.ok(out.length > 3, "80 kB/s forces size-based splits before the 100-second boundary");
  assert.ok(out.every((c) => c.bytes <= MAX_CHUNK_BYTES), JSON.stringify(out));
  assert.equal(out[0].startSec, 0);
  assert.equal(out.at(-1).endSec, 300);
  for (let i = 1; i < out.length; i++) assert.equal(out[i].startSec, out[i - 1].endSec);
  assert.deepEqual(out.map((c) => c.index), out.map((_, i) => i));
  assert.equal((await chunk(frames(300, 100), 100, MAX_CHUNK_BYTES)).length, 3);
});

test("merging places words by each chunk's own start, whatever its length", () => {
  const merged = mergeChunkTranscripts([
    { chunk_index: 2, start_sec: 152.5, end_sec: 160, transcript: "", word_segments_json: [{ start: 1, end: 1.5, word: "end." }] },
    { chunk_index: 0, start_sec: 0, end_sec: 100, transcript: "", word_segments_json: [{ start: 99, end: 99.6, word: "first" }] },
    { chunk_index: 1, start_sec: 100, end_sec: 152.5, transcript: "", word_segments_json: [{ start: 0, end: 0.4, word: "second" }] },
  ]);
  assert.deepEqual(merged.word_segments_json.map((w) => w.start), [99, 100, 153.5]);
  assert.equal(merged.transcript, "first second end.");
});
