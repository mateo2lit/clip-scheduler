// Run: node --test scripts/test-calendar-range.mjs
// The calendar loads only the visible month or week (plus a week either side), so a team with more
// than 1,000 posts no longer loses its newest ones to the row cap.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { loadTs, root } from "./harness.mjs";

const { calendarFetchRange, agendaDays, dropTime, isPastTime } = loadTs("src/lib/calendarRange.ts");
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

test("the phone list shows only days with posts in the visible month, in time order", () => {
  const at = (...a) => ({ scheduled_for: new Date(...a).toISOString() });
  const posts = [at(2026, 11, 20, 19), at(2026, 11, 20, 8), at(2026, 11, 2, 9), at(2026, 10, 30, 9), at(2027, 0, 1, 0)];
  const days = agendaDays(posts, "month", new Date(2026, 11, 17));
  assert.deepEqual([...days].map((d) => [d.date.getDate(), d.items.length]), [[2, 1], [20, 2]]);
  assert.equal(new Date(days[1].items[0].scheduled_for).getHours(), 8);
});

test("a dropped post keeps its time of day on a day, and moves to the hour on a slot", () => {
  const iso = new Date(2026, 11, 20, 18, 20).toISOString();
  assert.equal(dropTime("day-2026-12-22", iso).getTime(), new Date(2026, 11, 22, 18, 20).getTime());
  assert.equal(dropTime("slot-20261222:07", iso).getTime(), new Date(2026, 11, 22, 7, 0).getTime());
  assert.equal(dropTime("day-2026-12-20", iso), null, "back on its own day: nothing changes");
  assert.equal(dropTime("slot-20261220:18", iso), null, "back in its own hour: the minutes are kept");
  assert.equal(dropTime("elsewhere", iso), null);
});

test("times in the past are refused, with a minute's leeway", () => {
  const now = new Date(2026, 11, 20, 18, 20, 40).getTime();
  assert.equal(isPastTime(new Date(2026, 11, 20, 18, 20), now), false);
  assert.equal(isPastTime(new Date(2026, 11, 20, 18, 19), now), true);
  assert.equal(isPastTime(new Date(2026, 11, 19), now), true);
  assert.equal(isPastTime(new Date(2026, 11, 21), now), false);
});

test("dragging and the popover both check for a past time before calling the server", () => {
  for (const file of ["src/app/calendar/page.tsx", "src/app/calendar/components/PostPopover.tsx"]) {
    const source = fs.readFileSync(path.join(root, file), "utf8");
    const check = source.indexOf("if (isPastTime(");
    assert.ok(check > 0 && check < source.indexOf('"/api/scheduled-posts/reschedule"'), file);
  }
});

test("month and week views scroll inside the page, so no hour or week is out of reach", () => {
  for (const file of ["MonthView", "WeekView"]) {
    assert.match(fs.readFileSync(path.join(root, `src/app/calendar/components/${file}.tsx`), "utf8"), /overflow-y-auto h-full/);
  }
});
