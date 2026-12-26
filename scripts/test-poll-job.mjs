// Run: node --test scripts/test-poll-job.mjs
// The AI Clips pages follow a job until the server says it is over, however long the video takes.
import test from "node:test";
import assert from "node:assert/strict";
import { pollJob, pollDelayMs } from "../src/lib/aiClips/pollJob.ts";
import { DOWNLOAD_FAILED, isDownloadFailure } from "../src/app/ai-clips/waitCopy.ts";
import { loadTs } from "./harness.mjs";

const { loadCaptionStyle, saveCaptionStyle } = loadTs("src/app/ai-clips/captionStylePref.ts");

/** Runs a poll on a fake clock; `answer(minutes)` is the server's reply at that time. */
async function run(answer, stopAfterMinutes = 300) {
  let t = 0;
  let requests = 0;
  const seen = [];
  let stop = () => {};
  await new Promise((resolve) => {
    stop = pollJob(
      async () => { requests++; return answer(t / 60_000); },
      (job) => { seen.push({ status: job.status, minute: t / 60_000 }); if (job.status === "done" || job.status === "failed") setImmediate(resolve); },
      { now: () => t, wait: async (ms) => { t += ms; if (t > stopAfterMinutes * 60_000) { stop(); resolve(); } await null; } },
    );
  });
  return { seen, requests };
}

test("a job that takes over an hour is followed to its end and never called failed", async () => {
  const { seen } = await run((min) => ({ status: min < 70 ? "transcribing" : "done" }));
  assert.equal(seen.at(-1).status, "done");
  assert.ok(seen.at(-1).minute >= 70);
  assert.ok(!seen.some((s) => s.status === "failed"));
});

test("network errors and missing replies are retried", async () => {
  let n = 0;
  const { seen } = await run(() => { n++; if (n === 1) throw new Error("offline"); return n === 2 ? null : { status: "failed" }; });
  assert.deepEqual(seen.map((s) => s.status), ["failed"]);
});

test("polling slows down on long jobs, and stops when the page says so", async () => {
  assert.ok(pollDelayMs(0) < pollDelayMs(20 * 60_000) && pollDelayMs(20 * 60_000) < pollDelayMs(60 * 60_000));
  const { requests } = await run(() => ({ status: "transcribing" }), 180);
  assert.ok(requests < 1200, `${requests} requests in 3 hours`);
});

test("a download that ran out of time offers the file upload instead", () => {
  assert.ok(isDownloadFailure(DOWNLOAD_FAILED.timeout));
});

test("the caption look is remembered, the title and dragged positions are not", () => {
  const store = { value: null, setItem(_k, v) { this.value = v; }, getItem() { return this.value; } };
  const base = { styleVersion: 2, fontFamily: "Montserrat", fontSize: 77, titleText: "" };
  assert.deepEqual(loadCaptionStyle(base, store), base);
  saveCaptionStyle({ ...base, fontFamily: "Anton", titleText: "My clip", customCaptionY: 0.4 }, store);
  assert.deepEqual({ ...loadCaptionStyle(base, store) }, { ...base, fontFamily: "Anton" });
  store.value = "{broken";
  assert.deepEqual(loadCaptionStyle(base, store), base);
});
