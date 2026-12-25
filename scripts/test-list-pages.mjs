// Run: node --test scripts/test-list-pages.mjs
// The calendar, queue, posted and drafts pages change posts only through the server, with a
// sign-in token asked for each time, and say when a load failed instead of looking empty.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { loadTs, root } from "./harness.mjs";

const read = (file) => fs.readFileSync(path.join(root, file), "utf8");
const pages = ["calendar", "scheduled", "posted", "drafts"].map((p) => `src/app/${p}/page.tsx`);

test("no page deletes or updates posts straight from the browser", () => {
  for (const file of pages) assert.doesNotMatch(read(file), /\.(delete|update|upsert|insert)\(\s*[{)]/, file);
});

test("no page keeps a sign-in token from page load for later actions", () => {
  for (const file of pages) assert.doesNotMatch(read(file), /setToken\(/, file);
});

test("every page has a failed-load message", () => {
  for (const file of pages) assert.match(read(file), /Couldn&apos;t load your/, file);
});

test("the calendar's reconnect link opens a tab the settings page has", () => {
  const tab = read("src/app/calendar/components/PostPopover.tsx").match(/\/settings\?tab=([a-z]+)/)[1];
  assert.equal(tab, "connected");
});

test("account names are given only where a platform has several accounts", () => {
  const { accountNamesWhenSeveral } = loadTs("src/lib/accountNames.ts");
  const names = accountNamesWhenSeveral([
    { id: "1", provider: "tiktok", profile_name: "One" },
    { id: "2", provider: "tiktok", profile_name: null, label: "Two" },
    { id: "3", provider: "youtube", profile_name: "Only" },
  ]);
  assert.deepEqual(JSON.parse(JSON.stringify([...names])), [["1", "One"], ["2", "Two"]]);
});

test("every calendar card is a real button with a name, so the keyboard can open it", () => {
  const card = read("src/app/calendar/components/PostCard.tsx");
  assert.doesNotMatch(card, /<div[^>]*onClick/);
  const buttons = card.match(/<button[\s\S]*?className/g);
  assert.equal(buttons.length, 3);
  for (const b of buttons) assert.match(b, /aria-label=\{label\}/);
});

test("week view opens the other posts of an hour", () => {
  assert.match(read("src/app/calendar/components/TimeSlot.tsx"), /onOverflow\(slotGroups/);
  assert.match(read("src/app/calendar/components/ProviderIcon.tsx"), /p === "x"/);
});

test("icon-only links and buttons on these pages have a name", () => {
  for (const file of ["src/app/calendar/components/CalendarHeader.tsx", ...pages.slice(1)]) assert.match(read(file), /aria-label="Back to dashboard"/, file);
  for (const file of ["PostPopover", "DayOverflowPanel"]) assert.match(read(`src/app/calendar/components/${file}.tsx`), /aria-label="Close"/, file);
});
