// Run: node --test scripts/test-posted-paging.mjs
// The Posted page loaded every posted row at once (and the database stops at 1,000 rows
// without saying so). The list now loads 50 rows at a time, newest first, with "Load more".
// The header numbers come from a light query of all rows, counted the same way as before.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import * as paging from "../src/lib/postedPaging.ts";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

test("pages are 50 rows, back to back", () => {
  assert.equal(paging.POSTED_PAGE_SIZE, 50);
  assert.deepEqual(paging.postedPageRange(0), { from: 0, to: 49 });
  assert.deepEqual(paging.postedPageRange(50), { from: 50, to: 99 });
});

test("a full page may have more after it; a short page is the end", () => {
  assert.equal(paging.postedHasMore(50), true);
  assert.equal(paging.postedHasMore(49), false);
  assert.equal(paging.postedHasMore(0), false);
});

test("header numbers count uploads (groups), platforms and this month's uploads", () => {
  const now = new Date("2026-12-10T12:00:00Z");
  const rows = [
    { id: "1", group_id: "g1", provider: "youtube", posted_at: "2026-12-09T10:00:00Z" },
    { id: "2", group_id: "g1", provider: "tiktok", posted_at: "2026-12-09T09:59:00Z" },
    { id: "3", group_id: null, provider: "x", posted_at: "2026-12-02T10:00:00Z" },
    { id: "4", group_id: "g2", provider: "youtube", posted_at: "2026-11-20T10:00:00Z" },
    { id: "5", group_id: "g3", provider: null, posted_at: null },
  ];
  assert.deepEqual(paging.summarizePosted(rows, now), { uploads: 4, platforms: 4, thisMonth: 2 });
  assert.deepEqual(paging.summarizePosted([], now), { uploads: 0, platforms: 0, thisMonth: 0 });
});

test("the page loads the list by range, keeps posted_at newest-first, and offers Load more", () => {
  const source = fs.readFileSync(path.join(root, "src/app/posted/page.tsx"), "utf8");
  const code = ts.transpileModule(source, {
    compilerOptions: { removeComments: true, jsx: ts.JsxEmit.Preserve, target: ts.ScriptTarget.ES2022 }, fileName: "page.tsx",
  }).outputText;
  assert.match(code, /\.range\(/);
  assert.match(code, /postedPageRange\(/);
  assert.match(code, /summarizePosted\(/);
  assert.match(code, /Load more/);
  const orders = [...code.matchAll(/\.order\("posted_at", \{ ascending: false \}\)/g)];
  assert.ok(orders.length >= 2, "list and summary both keep the existing order");
});
