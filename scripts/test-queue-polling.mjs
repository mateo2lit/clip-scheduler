// Run: node --test scripts/test-queue-polling.mjs
// The Scheduled page refreshes often only while a post is going out, rendering or nearly due.
import test from "node:test";
import assert from "node:assert/strict";
import { queueRefreshMs } from "../src/lib/queuePolling.ts";

const now = Date.parse("2026-01-01T12:00:00Z");
const at = (minutes, status = "scheduled") => ({ status, scheduled_for: new Date(now + minutes * 60_000).toISOString() });

test("quiet queue: once a minute", () => {
  assert.equal(queueRefreshMs([], false, now), 60_000);
  assert.equal(queueRefreshMs([at(60), at(-600, "failed")], false, now), 60_000);
});

test("something is happening or about to: every few seconds", () => {
  assert.equal(queueRefreshMs([at(60), at(-1, "posting")], false, now), 5_000);
  assert.equal(queueRefreshMs([at(-3, "ig_processing")], false, now), 5_000);
  assert.equal(queueRefreshMs([at(1)], false, now), 5_000);
  assert.equal(queueRefreshMs([at(-2)], false, now), 5_000, "due and waiting to start");
  assert.equal(queueRefreshMs([at(60)], true, now), 5_000, "a video is still rendering");
});
