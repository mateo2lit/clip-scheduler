// Run: node --test scripts/test-comments-refresh-range.mjs
// The comments page refreshes itself every 60 seconds. The refresh used to call
// fetchComments(token) with no range, which fell back to 7 days, so a 14- or 30-day view
// shrank to 7 days a minute after the user picked it. Every fetch must say which range.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const source = fs.readFileSync(path.join(root, "src/app/comments/page.tsx"), "utf8");
const code = ts.transpileModule(source, {
  compilerOptions: { removeComments: true, jsx: ts.JsxEmit.Preserve, target: ts.ScriptTarget.ES2022 },
  fileName: "page.tsx",
}).outputText;

test("every comments fetch passes the selected range", () => {
  const calls = [...code.matchAll(/fetchComments\(([^)]*)\)/g)].map((m) => m[1].trim());
  assert.ok(calls.length >= 3, "found the fetch calls");
  for (const args of calls) {
    assert.match(args, /,/, `fetchComments(${args}) must pass a range`);
  }
});

test("the timer reads the current range, not the one captured when it started", () => {
  assert.match(code, /fetchComments\(token, dateRangeRef\.current\)/);
  assert.match(code, /dateRangeRef\.current = dateRange/);
});

test("there is no silent 7-day fallback", () => {
  assert.doesNotMatch(code, /range \|\| "7d"/);
});
