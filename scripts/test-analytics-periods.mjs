// Run: node --test scripts/test-analytics-periods.mjs
// The analytics page compares the selected period with the one before it. It used to fetch
// every platform twice (the range, plus 60 days for the comparison), took "previous" as
// everything in the 60 days older than the window (so 1w was compared with ~53 days), and
// for 1y filtered a 60-day fetch down to nothing. Now: one fetch, an equal-length previous
// period, and no comparison at all when the data for it was not fetched.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import * as periods from "../src/lib/analyticsPeriods.ts";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const NOW = Date.parse("2026-12-10T12:00:00Z");
const DAY = 24 * 60 * 60 * 1000;
const post = (daysAgo, views = 1) => ({ postedAt: new Date(NOW - daysAgo * DAY).toISOString(), views, likes: 0, comments: 0 });

test("24h, 1w and 1m are served by one 60-day fetch; 1y by its own", () => {
  assert.equal(periods.fetchRangeFor("24h"), "2m");
  assert.equal(periods.fetchRangeFor("1w"), "2m");
  assert.equal(periods.fetchRangeFor("1m"), "2m");
  assert.equal(periods.fetchRangeFor("1y"), "1y");
});

test("1w: previous period is the week before, not the 53 days before", () => {
  const data = [post(1, 10), post(6.9, 20), post(7.5, 100), post(13.9, 200), post(14.1, 999), post(50, 999)];
  const { current, previous } = periods.splitPeriods(data, "1w", NOW);
  assert.deepEqual(current.map((m) => m.views), [10, 20]);
  assert.deepEqual(previous.map((m) => m.views), [100, 200]);
});

test("1m: previous period is days 30-60", () => {
  const data = [post(29, 1), post(31, 2), post(59, 3)];
  const { current, previous } = periods.splitPeriods(data, "1m", NOW);
  assert.deepEqual(current.map((m) => m.views), [1]);
  assert.deepEqual(previous.map((m) => m.views), [2, 3]);
});

test("1y: no comparison, and the year's data is kept as is", () => {
  const data = [post(1), post(200), post(364)];
  const { current, previous } = periods.splitPeriods(data, "1y", NOW);
  assert.equal(previous, null);
  assert.equal(current.length, 3);
});

test("totals add up, with missing shares as 0", () => {
  assert.deepEqual(periods.sumTotals([{ views: 1, likes: 2, comments: 3 }, { views: 4, likes: 5, comments: 6, shares: 7 }]),
    { views: 5, likes: 7, comments: 9, shares: 7 });
});

test("the page makes one metrics request per view and uses the shared split", () => {
  const source = fs.readFileSync(path.join(root, "src/app/analytics/page.tsx"), "utf8");
  const code = ts.transpileModule(source, {
    compilerOptions: { removeComments: true, jsx: ts.JsxEmit.Preserve, target: ts.ScriptTarget.ES2022 }, fileName: "page.tsx",
  }).outputText;
  assert.equal((code.match(/\/api\/analytics\/metrics/g) ?? []).length, 1);
  assert.match(code, /fetchRangeFor\(range\)/);
  assert.match(code, /splitPeriods\(/);
});
