// Run: node --test scripts/test-calendar-range.mjs
// The calendar loads only the visible month or week (plus a week either side), so a team with more
// than 1,000 posts no longer loses its newest ones to the row cap.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { loadTs, root } from "./harness.mjs";

const { calendarFetchRange } = loadTs("src/lib/calendarRange.ts");
const local = (y, m, d) => new Date(y, m - 1, d).toISOString();

test("month view: the month plus a week either side", () => {
  assert.deepEqual({ ...calendarFetchRange("month", new Date(2026, 11, 17, 15, 30)) }, { from: local(2026, 11, 24), to: local(2027, 1, 8) });
});

test("week view: the Monday-to-Monday week plus a week either side", () => {
  // Thursday 2026-12-10: its week starts Monday 2026-12-07.
  assert.deepEqual({ ...calendarFetchRange("week", new Date(2026, 11, 10, 9)) }, { from: local(2026, 11, 30), to: local(2026, 12, 21) });
  // A Sunday belongs to the week that started the Monday before.
  assert.deepEqual({ ...calendarFetchRange("week", new Date(2026, 11, 13)) }, { from: local(2026, 11, 30), to: local(2026, 12, 21) });
});

test("the calendar page filters its posts query to that range and reloads when the view moves", () => {
  const page = fs.readFileSync(path.join(root, "src/app/calendar/page.tsx"), "utf8");
  assert.match(page, /calendarFetchRange\(view, viewDate\)/);
  assert.match(page, /\.gte\("scheduled_for", range\.from\)/);
  assert.match(page, /\.lt\("scheduled_for", range\.to\)/);
  assert.match(page, /\[teamId, range\.from, range\.to\]/);
});
