// Run: node --test scripts/test-post-group-status.mjs
// A post that goes to several platforms shows its worst status, on the calendar and in the queue.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { loadTs, root } from "./harness.mjs";

const { computeGroupStatus, groupScheduledFor } = loadTs("src/lib/postGroupStatus.ts");
const { groupPosts, STATUS_META, PROVIDER_META } = loadTs("src/app/calendar/types.ts");
const status = (...list) => computeGroupStatus(list.map((s) => ({ status: s })));

test("any failure shows, whichever platform comes first", () => {
  assert.equal(status("posted", "failed"), "partial_failure");
  assert.equal(status("failed", "posted"), "partial_failure");
  assert.equal(status("scheduled", "failed"), "partial_failure");
  assert.equal(status("posting", "failed"), "partial_failure");
  assert.equal(status("failed", "failed"), "failed");
});

test("posted only when every platform is posted", () => {
  assert.equal(status("posted", "posted"), "posted");
  assert.equal(status("posted", "scheduled"), "scheduled");
  assert.equal(status("posted", "ig_processing"), "posting");
  assert.equal(status("scheduled", "posting"), "posting");
  assert.equal(status("scheduled"), "scheduled");
});

test("a group sits at the time of the platform still waiting", () => {
  const rows = [{ status: "posted", scheduled_for: "a" }, { status: "scheduled", scheduled_for: "b" }];
  assert.equal(groupScheduledFor(rows), "b");
  assert.equal(groupScheduledFor([{ status: "posted", scheduled_for: "a" }]), "a");
});

test("the calendar groups with it and has a label for every status and platform", () => {
  const row = (id, provider, s) => ({ id, provider, status: s, group_id: "g", title: "Clip", description: null, scheduled_for: "2026-12-25T10:00:00Z", thumbnail_path: null, platform_account_id: null, last_error: null });
  const [group] = groupPosts([row("1", "youtube", "posted"), row("2", "tiktok", "failed")]);
  assert.equal(group.status, "partial_failure");
  for (const s of ["failed", "partial_failure", "posting", "ig_processing", "scheduled", "posted"]) assert.ok(STATUS_META[s]?.label, s);
  assert.equal(PROVIDER_META.x.label, "X");
});

test("the calendar also loads posts that are being published", () => {
  const page = fs.readFileSync(path.join(root, "src/app/calendar/page.tsx"), "utf8");
  assert.match(page, /\.in\("status", \[[^\]]*"posting"/);
});
