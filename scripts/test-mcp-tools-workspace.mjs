// Run: node --test scripts/test-mcp-tools-workspace.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { loadService, plain, A, T } from "./apiFixtures.mjs";
import { mcpDb, mcpActor, toolHarness } from "./mcpFixtures.mjs";

const tools = (db) => toolHarness(db, "src/lib/mcp/tools/workspace.ts", "WORKSPACE_TOOLS");

test("get_workspace: exactly Phase 1a's workspace (it has no plan fields), and a short summary", async () => {
  const db = mcpDb();
  const out = await tools(db)("get_workspace", {});
  const svc = plain(await loadService("src/lib/services/accounts.ts", db).getWorkspace(mcpActor()));
  assert.deepEqual(out.structuredContent, svc);
  assert.deepEqual(Object.keys(out.structuredContent).sort(), ["key", "limits", "storage", "team"]);
  assert.match(out.content[0].text, /^Workspace "Studio"\. Key "Test key" in prepare mode, for every account its user connected\. Storage: [\d.]+ GB used/);
  assert.doesNotMatch(JSON.stringify(out), /\b(plan|plan_status|upgrade|pricing)\b/i);
});

test("list_accounts: exactly what listAccounts returns", async () => {
  const db = mcpDb();
  const out = await tools(db)("list_accounts", {});
  assert.deepEqual(out.structuredContent, { accounts: plain(await loadService("src/lib/services/accounts.ts", db).listAccounts(mcpActor())) });
  assert.ok(!out.structuredContent.accounts.some((a) => a.id === A.mateBsky || a.id === A.foreignBsky));
  // Platforms that are off for the team (YouTube, TikTok, LinkedIn, Pinterest outside preview) are not listed.
  assert.ok(!out.structuredContent.accounts.some((a) => ["youtube", "tiktok", "linkedin", "pinterest"].includes(a.platform)));
});

test("two accounts on one platform: each has its own id and name in the text", async () => {
  const text = (await tools(mcpDb())("list_accounts", {})).content[0].text;
  const xLines = text.split("\n").filter((l) => l.startsWith("- X ·"));
  assert.equal(xLines.length, 2);
  assert.match(xLines[0], new RegExp(`id (${A.x1}|${A.x2})`));
  assert.notEqual(xLines[0], xLines[1]);
  assert.match(text, /waits for approval/);
});

test("no accounts: the text says where accounts come from", async () => {
  const out = await tools(mcpDb())("list_accounts", {}, mcpActor({ allowedAccountIds: ["00000000-0000-4000-8000-000000009999"] }));
  assert.deepEqual(out.structuredContent.accounts, []);
  assert.match(out.content[0].text, /^No accounts are available to this key\./);
});

test("arguments are refused, so identity can't be passed in", async () => {
  const out = await tools(mcpDb())("list_accounts", { team_id: T.team });
  assert.equal(out.structuredContent.error.code, "validation_failed");
});
