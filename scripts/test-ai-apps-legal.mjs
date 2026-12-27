// Run: node --test scripts/test-ai-apps-legal.mjs
// AI apps can be opened to every customer only after the Privacy Policy and Terms cover them.
// The steps are in docs/open-ai-apps-to-customers.md.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { loadTs } from "./harness.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (file) => fs.readFileSync(path.join(root, file), "utf8");
const { LEGAL_PAGES_COVER_AI_APPS } = loadTs("src/lib/apiV1/rollout.ts", { env: {} });

test("open to every customer only when both legal pages cover AI apps", () => {
  if (!LEGAL_PAGES_COVER_AI_APPS) return;
  const why = "is not updated for AI apps. Do the steps in docs/open-ai-apps-to-customers.md first.";
  assert.match(read("src/app/privacy/page.tsx"), /AI Apps and API Access/, `The Privacy Policy ${why}`);
  assert.match(read("src/app/terms/page.tsx"), /You may connect AI apps or use API keys/, `The Terms ${why}`);
});

test("the steps stay where the switch and AGENTS.md point to", () => {
  assert.ok(fs.existsSync(path.join(root, "docs/open-ai-apps-to-customers.md")));
  assert.match(read("AGENTS.md"), /docs\/open-ai-apps-to-customers\.md/);
});
