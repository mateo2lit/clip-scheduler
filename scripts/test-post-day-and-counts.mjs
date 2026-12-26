// Run: node --test scripts/test-post-day-and-counts.mjs
// Past posts are named by calendar day where the viewer is, the dashboard counts posts the way the
// list pages do, and a small trend line says which numbers it runs between.
import test from "node:test";
import assert from "node:assert/strict";
import { calendarDaysBetween, postedDayLabel } from "../src/lib/postedDay.ts";
import { ROWS_PER_READ, countWaitingPosts, readAllRows } from "../src/lib/postCounts.ts";
import { trendRange } from "../src/lib/trendRange.ts";

function inZone(tz, run) {
  const before = process.env.TZ;
  process.env.TZ = tz;
  try { run(); } finally { if (before === undefined) delete process.env.TZ; else process.env.TZ = before; }
}

test("posted days change at midnight, not after 24 hours", () => inZone("America/New_York", () => {
  const now = new Date("2026-12-26T10:00:00Z"); // Sat 5:00 AM
  assert.equal(postedDayLabel("2026-12-26T05:00:00Z", now), "Today"); // midnight exactly
  assert.equal(postedDayLabel("2026-12-26T04:59:00Z", now), "Yesterday"); // 11:59 PM, 5 hours ago
  assert.equal(postedDayLabel("2026-12-25T14:00:00Z", now), "Yesterday"); // 20 hours ago
  assert.equal(postedDayLabel("2026-12-22T17:00:00Z", now), "4 days ago"); // less than 4 x 24 hours
  assert.equal(postedDayLabel("2026-12-20T05:00:00Z", now), "6 days ago");
  assert.match(postedDayLabel("2026-12-19T17:00:00Z", now), /19/);
}));

test("the same post can fall on another day in another time zone", () => {
  const at = "2026-12-26T02:00:00Z", now = new Date("2026-12-26T12:00:00Z");
  inZone("America/New_York", () => assert.equal(postedDayLabel(at, now), "Yesterday"));
  inZone("Asia/Tokyo", () => assert.equal(postedDayLabel(at, now), "Today"));
});

test("the 23 and 25 hour days when the clocks change count once", () => inZone("America/New_York", () => {
  // Clocks go forward on Mar 8 and back on Nov 1, 2026.
  assert.equal(calendarDaysBetween(new Date(2026, 2, 8, 0, 30), new Date(2026, 2, 9, 0, 0)), 1);
  assert.equal(postedDayLabel(new Date(2026, 2, 7, 23, 30).toISOString(), new Date(2026, 2, 9, 0, 15)), "2 days ago");
  assert.equal(postedDayLabel(new Date(2026, 10, 1, 0, 5).toISOString(), new Date(2026, 10, 1, 23, 55)), "Today"); // 24h 50m apart
  assert.equal(postedDayLabel(new Date(2026, 9, 31, 23, 55).toISOString(), new Date(2026, 10, 2, 0, 5)), "2 days ago");
}));

test("odd dates: none, unreadable, slightly ahead, over a year old", () => {
  const now = new Date(2026, 5, 1, 12, 0);
  assert.equal(postedDayLabel(null, now), "Unknown");
  assert.equal(postedDayLabel("soon", now), "soon");
  assert.equal(postedDayLabel(new Date(2026, 5, 1, 12, 5).toISOString(), now), "Today");
  assert.match(postedDayLabel(new Date(2024, 0, 5).toISOString(), now), /2024/);
});

test("waiting posts: one per upload, failed ones left out", () => {
  const rows = [
    { id: "1", group_id: "a", status: "scheduled" }, { id: "2", group_id: "a", status: "scheduled" },
    { id: "3", group_id: "b", status: "failed" }, { id: "4", group_id: null, status: "failed" },
    { id: "5", group_id: "c", status: "failed" }, { id: "6", group_id: "c", status: "scheduled" }, // still going out to one platform
    { id: "7", group_id: null, status: "posting" }, { id: "8", group_id: null, status: "ig_processing" },
  ];
  assert.equal(countWaitingPosts(rows), 4);
  assert.equal(countWaitingPosts([]), 0);
});

test("counting reads every page, and gives no number when a read fails", async () => {
  const table = Array.from({ length: ROWS_PER_READ + 5 }, (_, i) => ({ id: String(i) }));
  const read = async (from, to) => ({ data: table.slice(from, to + 1), error: null });
  assert.equal((await readAllRows(read)).length, ROWS_PER_READ + 5);
  assert.deepEqual(await readAllRows(async () => ({ data: [], error: null })), []);
  assert.equal(await readAllRows(async (from) => (from ? { data: null, error: { message: "x" } } : read(0, ROWS_PER_READ - 1))), null);
});

test("a trend line runs between its lowest and highest value and names both", () => {
  const { domain, label } = trendRange([14000, 14330, 14100]);
  assert.ok(domain[0] < 14000 && domain[0] > 13900 && domain[1] > 14330 && domain[1] < 14430);
  assert.equal(label, "Low 14,000, high 14,330");
  assert.deepEqual(trendRange([50, 50]), { domain: [49, 51], label: "No change: 50" });
});
