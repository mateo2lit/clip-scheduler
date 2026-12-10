// Minimal MCP client over a route handler, for scripts/test-mcp-*.mjs (not a test itself).
import { RAW_KEY, MCP_PROTOCOL_PROFILE } from "./mcpFixtures.mjs";

export const MODERN = "2026-07-28";
const CLIENT = { name: "node-test", version: "1.0.0" };
const URL_ = "https://clipdash.test/api/mcp";

export async function post(handler, body, headers = {}, method = "POST") {
  const init = { method, headers: { "content-type": "application/json", accept: "application/json, text/event-stream", ...headers } };
  if (method === "POST") init.body = typeof body === "string" ? body : JSON.stringify(body);
  const res = await handler(new Request(URL_, init));
  const text = await res.text();
  let json = null;
  if ((res.headers.get("content-type") ?? "").includes("text/event-stream")) {
    const messages = text.split("\n").filter((l) => l.startsWith("data:")).map((l) => JSON.parse(l.slice(5)));
    json = messages.find((m) => "result" in m || "error" in m) ?? null;
  } else if (text) {
    try { json = JSON.parse(text); } catch { json = text; }
  }
  return { status: res.status, headers: res.headers, body: json };
}

const authHeader = (key) => (key === null ? {} : { authorization: `Bearer ${key}` });

export function modern(handler, method, params = {}, { key = RAW_KEY, version = MODERN, headers = {}, id = 1 } = {}) {
  const meta = { "io.modelcontextprotocol/protocolVersion": version, "io.modelcontextprotocol/clientInfo": CLIENT,
    "io.modelcontextprotocol/clientCapabilities": {} };
  return post(handler, { jsonrpc: "2.0", id, method, params: { ...params, _meta: meta } }, {
    ...authHeader(key), "mcp-protocol-version": version, "mcp-method": method,
    ...(params.name ? { "mcp-name": params.name } : {}), ...headers,
  });
}

export async function legacySession(handler, { key = RAW_KEY, version = "2025-06-18", sendVersionHeader = true } = {}) {
  const init = await post(handler, { jsonrpc: "2.0", id: 0, method: "initialize",
    params: { protocolVersion: version, capabilities: {}, clientInfo: CLIENT } }, authHeader(key));
  const negotiated = init.body?.result?.protocolVersion;
  const sid = init.headers.get("mcp-session-id");
  const h = { ...authHeader(key), ...(sendVersionHeader && negotiated ? { "mcp-protocol-version": negotiated } : {}),
    ...(sid ? { "mcp-session-id": sid } : {}) };
  const notified = await post(handler, { jsonrpc: "2.0", method: "notifications/initialized" }, h);
  let n = 1;
  return { init, notified, call: (method, params = {}) => post(handler, { jsonrpc: "2.0", id: n++, method, params }, h) };
}

/** tools/call in the newest era the chosen library speaks; returns the JSON-RPC result (or error). */
export async function toolCall(handler, name, args, opts = {}) {
  if (MCP_PROTOCOL_PROFILE === "dual-era") {
    const res = await modern(handler, "tools/call", { name, arguments: args }, opts);
    return res.body?.result ?? res.body;
  }
  const s = await legacySession(handler, opts);
  const res = await s.call("tools/call", { name, arguments: args });
  return res.body?.result ?? res.body;
}
