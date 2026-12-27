// Shared fixtures for scripts/test-mcp-*.mjs (not a test itself).
import crypto from "node:crypto";
import { createRequire } from "node:module";
import { makeDb, loadService, testActor, plain, ENV, T, U, KEY, NOW, HOUR, iso } from "./apiFixtures.mjs";

const require = createRequire(import.meta.url);

// ── Set from Task 0's result ──────────────────────────────────────────────
export const MCP_LIB_MODULES = ["mcp-handler", "@modelcontextprotocol/server"]; // [] for the hand-rolled handler
export const MCP_PROTOCOL_PROFILE = "dual-era"; // "legacy-only" with mcp-handler 1.1.0 + sdk 1.26.0
export const SHAPE_ERRORS_OWNED = true;          // false if the library validates arguments itself (Task 0 S7)
export const ERROR_STRUCTURED = true;            // false if error results cannot carry structuredContent (Task 0 S6)

export const RAW_KEY = `cd_live_${"K".repeat(43)}`;
export const keyRow = (over = {}) => ({
  id: KEY.mine, team_id: T.team, user_id: U.me, name: "Test bot", key_prefix: RAW_KEY.slice(0, 12),
  key_hash: crypto.createHash("sha256").update(RAW_KEY).digest("hex"), mode: "prepare", allowed_account_ids: null,
  expires_at: null, last_used_at: null, revoked_at: null, created_at: iso(NOW - 10 * HOUR), ...over,
});
/** makeDb (seedWorkspace + extra rows) with the test key stored; `key` overrides its columns (api_keys is column-checked). */
export function mcpDb({ key = {}, ...tables } = {}, opts = {}) {
  return makeDb({ api_keys: [keyRow(key)], ...tables }, opts);
}
/** Phase 1a's testActor on the MCP channel (testActor alone defaults to channel "rest"). */
export const mcpActor = (over = {}) => testActor({ channel: "mcp", ...over });
export function mcpLibMocks() {
  return Object.fromEntries(MCP_LIB_MODULES.map((m) => [m, require(m)]));
}
// No other package mock is needed: 1a's videoProbe.ts reads MP4 boxes itself (it imports nothing),
// and loadTs passes zod and node:crypto through. Any other unmocked import fails loudly.
export function loadMcp(rel, db, { env = ENV, mocks = {}, emails } = {}) {
  return loadService(rel, db, { env, emails, mocks: { ...mcpLibMocks(), ...mocks } });
}
/** Calls tools of one group through the real dispatcher with a fixed actor. */
export function toolHarness(db, groupFile, groupExport, { env = ENV, emails } = {}) {
  const server = loadMcp("src/lib/mcp/server.ts", db, { env, emails });
  const group = loadMcp(groupFile, db, { env, emails })[groupExport];
  return async (name, args, actor = mcpActor()) => plain(await server.callTool(group, name, args, async () => actor));
}
