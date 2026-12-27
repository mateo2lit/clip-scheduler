// Run: node --test scripts/test-mcp-tools-workspace.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { loadService, plain, A, T, U, NOW, HOUR, iso, id } from "./apiFixtures.mjs";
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

test("list_accounts: exactly what accountList returns, with why a platform is off", async () => {
  const db = mcpDb();
  const out = await tools(db)("list_accounts", {});
  assert.deepEqual(out.structuredContent, plain(await loadService("src/lib/services/accounts.ts", db).accountList(mcpActor())));
  assert.ok(!out.structuredContent.accounts.some((a) => a.id === A.mateBsky || a.id === A.foreignBsky));
  // Accounts on platforms that are off for the team (YouTube and LinkedIn outside preview) are not listed; the reason is.
  assert.ok(!out.structuredContent.accounts.some((a) => ["youtube", "linkedin"].includes(a.platform)));
  assert.match(out.content[0].text, /^YouTube posting through AI apps and the API is not open yet: .+\nLinkedIn posting .+\n\d+ accounts available to this connection:/);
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
  assert.match(out.content[0].text, /^No accounts are available to this connection\./);
});

// ── Final fix wave (tasks 5-8 review) ──

test("list_accounts text with 30 accounts: whole lines within 2,000 characters, then how many more", async () => {
  const many = Array.from({ length: 30 }, (_, n) => ({ id: id(5000 + n), provider: "bluesky", user_id: U.me, team_id: T.team,
    profile_name: `Bluesky account number ${n} with a longer name`, label: null, expiry: null, last_reconnect_email_at: null,
    access_token: "SECRET-ACCESS", refresh_token: "SECRET-REFRESH", page_access_token: null }));
  const out = await tools(mcpDb({ platform_accounts: many }))("list_accounts", {});
  const text = out.content[0].text;
  assert.ok(out.structuredContent.accounts.length >= 30);
  assert.ok(text.length <= 2_000, String(text.length));
  const lines = text.split("\n").filter((l) => l.startsWith("- "));
  for (const l of lines) assert.match(l, / more posts in 24 h$/, "no line was cut");
  assert.equal(text.split("\n").at(-1), `… and ${out.structuredContent.accounts.length - lines.length} more in structuredContent.accounts`);
});

test("list_accounts text: label and needs reconnecting", async () => {
  const db = mcpDb();
  const ig = db.tables.platform_accounts.find((a) => a.id === A.ig);
  Object.assign(ig, { label: "Brand", expiry: iso(NOW - HOUR) });
  const out = await tools(db)("list_accounts", {});
  const acct = out.structuredContent.accounts.find((a) => a.id === A.ig);
  assert.deepEqual([acct.label, acct.needs_reconnect], ["Brand", true]);
  const line = out.content[0].text.split("\n").find((l) => l.includes(`id ${A.ig}`));
  assert.match(line, /^- Instagram · .* \(Brand\) · id /);
  assert.match(line, / · needs reconnecting on the Clip Dash website$/);
});

test("get_workspace text: the key's expiry and 'limited to N accounts'", async () => {
  const out = await tools(mcpDb())("get_workspace", {}, mcpActor({ allowedAccountIds: [A.ig, A.bsky], keyExpiresAt: iso(NOW + 24 * HOUR) }));
  assert.match(out.content[0].text, new RegExp(`in prepare mode, limited to 2 accounts, expires ${iso(NOW + 24 * HOUR).replace(/[.]/g, "\\.")}\\. Storage:`));
});

test("arguments are refused, so identity can't be passed in", async () => {
  const out = await tools(mcpDb())("list_accounts", { team_id: T.team });
  assert.equal(out.structuredContent.error.code, "validation_failed");
});
