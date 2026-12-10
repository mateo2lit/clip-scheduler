// Run: node --test scripts/test-upload-page-rules.mjs
// Upload page: a conversion or burn that never finishes stops being polled after 15 minutes, and a
// draft being edited is deleted only when every replacement row was created.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { loadTs, root } from "./harness.mjs";

const rules = loadTs("src/lib/uploadPageRules.ts");
const page = fs.readFileSync(path.join(root, "src/app/uploads/page.tsx"), "utf8");

test("a job is given up on after 15 minutes of polling, not before", () => {
  assert.equal(rules.JOB_POLL_CEILING_MS, 15 * 60_000);
  assert.equal(rules.jobPollTimedOut(0, 15 * 60_000 - 1), false);
  assert.equal(rules.jobPollTimedOut(0, 15 * 60_000), true);
});

test("the poll start is kept across status changes of one job and restarts for a new job", () => {
  const first = rules.pollStartFor(null, "j1", 1000);
  assert.deepEqual({ ...first }, { jobId: "j1", startedAt: 1000 });
  assert.equal(rules.pollStartFor(first, "j1", 9000), first);
  assert.deepEqual({ ...rules.pollStartFor(first, "j2", 9000) }, { jobId: "j2", startedAt: 9000 });
});

test("the edited draft is deleted only when every new row was created", () => {
  assert.equal(rules.mayDeleteEditedDraft(3, 0), true);
  assert.equal(rules.mayDeleteEditedDraft(3, 1), false);
  assert.equal(rules.mayDeleteEditedDraft(3, 3), false);
  assert.equal(rules.mayDeleteEditedDraft(0, 0), false);
});

test("the page uses these rules: both job polls time out, and the draft delete is gated", () => {
  assert.match(page, /from "@\/lib\/uploadPageRules"/);
  assert.equal((page.match(/jobPollTimedOut\(/g) ?? []).length, 2, "conversion and burn polls");
  assert.match(page, /setConversionError\(JOB_TOO_LONG_MESSAGE\)/);
  assert.match(page, /setBurnError\(JOB_TOO_LONG_MESSAGE\)/);
  assert.match(page, /if \(draftEditGroupId && mayDeleteEditedDraft\(totalPostsToCreate, errors\.length\)\)/);
});
