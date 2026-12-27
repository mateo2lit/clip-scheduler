// The browser side of scripts/box-host/server.mjs: a small stand-in for a chat app that draws the Clip Dash
// box the way MCP Apps hosts do (AppBridge from ext-apps, a sandboxed iframe, the resource's own CSP).
import { AppBridge, PostMessageTransport } from "@modelcontextprotocol/ext-apps/app-bridge";

const UI = "io.modelcontextprotocol/ui";
const MIME = "text/html;profile=mcp-app";
const q = new URLSearchParams(location.search);
/** What this chat app can do; every one is a query parameter, so a state is one address. */
const opts = {
  theme: q.get("theme") ?? "light",
  width: Number(q.get("width") ?? 640),
  full: q.get("full") !== "0", // offers full screen
  protocol: q.get("protocol") ?? "2026", // 2026 | 2025 (says nothing about boxes)
  box: q.get("box") !== "0", // draws boxes at all
  meta: q.get("meta") !== "0", // passes a result's _meta on
  context: q.get("context") !== "0", // takes updateModelContext
  links: q.get("links") !== "0", // opens links
  state: q.get("state") !== "0", // keeps the view state
  zone: q.get("zone") ?? "America/Chicago",
};
const $ = (id) => document.getElementById(id);
// One address is one chat: its stored result and view state outlive a reload.
const CHAT = `chat${location.search}`, STATE = `state${location.search}`;
const seen = []; // everything the assistant can read
let id = 0;

async function rpc(method, params = {}) {
  const modern = opts.protocol === "2026";
  const meta = modern ? { _meta: {
    "io.modelcontextprotocol/protocolVersion": "2026-07-28", "io.modelcontextprotocol/clientInfo": { name: "clipdash-box-host", version: "1" },
    "io.modelcontextprotocol/clientCapabilities": opts.box ? { extensions: { [UI]: { mimeTypes: [MIME] } } } : {},
  } } : {};
  const res = await fetch("/mcp", {
    method: "POST", body: JSON.stringify({ jsonrpc: "2.0", id: ++id, method, params: { ...params, ...meta } }),
    headers: { "content-type": "application/json", accept: "application/json, text/event-stream", "mcp-protocol-version": modern ? "2026-07-28" : "2025-11-25",
      ...(modern ? { "mcp-method": method, ...(params.name || params.uri ? { "mcp-name": params.name ?? params.uri } : {}) } : {}) },
  });
  const text = await res.text();
  const body = text.startsWith("{") ? JSON.parse(text) : text.split("\n").filter((l) => l.startsWith("data:")).map((l) => JSON.parse(l.slice(5))).find((m) => "result" in m || "error" in m);
  if (!body?.result) throw new Error(body?.error?.message ?? `HTTP ${res.status}`);
  return body.result;
}

const assistantReads = (what, result) => {
  seen.push({ what, content: result.content, structuredContent: result.structuredContent });
  $("log").textContent = seen.map((s) => `${s.what}\n${JSON.stringify({ content: s.content, structuredContent: s.structuredContent }, null, 1)}`).reverse().join("\n\n");
};
function say(who, text) {
  const p = document.createElement("p");
  p.className = who;
  p.textContent = text;
  $("chat").append(p);
}

/** The policy a host builds from _meta.ui.csp: nothing external unless the resource asked for it. */
function policy(csp = {}) {
  const r = (csp.resourceDomains ?? []).join(" ");
  return `default-src 'none'; script-src 'unsafe-inline' ${r}; style-src 'unsafe-inline' ${r}; img-src data: ${r}; media-src data: blob: ${r}; font-src ${r || "'none'"}; connect-src ${(csp.connectDomains ?? []).join(" ") || "'none'"}; frame-src 'none'; base-uri 'none'; form-action 'none'`;
}

const calls = [];
let bridge = null;
async function draw(args, result) {
  const { tools } = await rpc("tools/list");
  const tool = tools.find((t) => t.name === "open_post_box");
  const uri = tool._meta?.ui?.resourceUri;
  if (!opts.box || !uri) return say("bot", result.content[0].text);
  const resource = (await rpc("resources/read", { uri })).contents[0];
  const frame = document.createElement("iframe");
  frame.sandbox = "allow-scripts allow-forms";
  frame.title = "Clip Dash box";
  frame.style.width = `${opts.width}px`;
  $("chat").append(frame);
  const context = () => ({
    theme: opts.theme, displayMode: document.body.classList.contains("full") ? "fullscreen" : "inline", availableDisplayModes: opts.full ? ["inline", "fullscreen"] : ["inline"],
    locale: "en-US", timeZone: opts.zone, platform: "web",
    ...(opts.state ? { viewState: JSON.parse(sessionStorage.getItem(STATE) ?? "null") } : {}),
  });
  bridge = new AppBridge(null, { name: "Box host", version: "1" }, {
    openLinks: {}, serverTools: {}, ...(opts.context ? { updateModelContext: { text: {} } } : { message: { text: {} } }), ...(opts.state ? { viewState: { maxBytes: 65536 } } : {}),
  }, { hostContext: context() });
  // As the spec asks of hosts: a box may only call tools meant for boxes.
  bridge.oncalltool = async (p) => {
    calls.push(p.name);
    const t = tools.find((x) => x.name === p.name);
    if (t?._meta?.ui?.visibility && !t._meta.ui.visibility.includes("app")) throw new Error("this tool is for the assistant only");
    const r = await rpc("tools/call", { name: p.name, arguments: p.arguments ?? {} });
    if (!opts.meta) delete r._meta;
    return r;
  };
  bridge.onopenlink = async ({ url }) => {
    say("info", `Opened outside the chat: ${url}`);
    window.opened = [...(window.opened ?? []), url];
    if (!opts.links) return { isError: true };
    if (!q.has("quiet")) window.open(url, "_blank");
    return {};
  };
  bridge.onupdatemodelcontext = async (p) => { assistantReads("the box told the assistant", p); return {}; };
  bridge.onmessage = async (p) => { say("me", p.content.map((c) => c.text).join(" ")); assistantReads("the person's message", p); return {}; };
  bridge.onsetviewstate = async ({ state }) => { sessionStorage.setItem(STATE, JSON.stringify(state)); return {}; };
  bridge.onrequestdisplaymode = async ({ mode }) => {
    if (mode === "fullscreen" && !opts.full) return { mode: "inline" };
    document.body.classList.toggle("full", mode === "fullscreen");
    setTimeout(() => bridge.setHostContext(context()), 0);
    return { mode };
  };
  bridge.onsizechange = ({ height }) => { if (height) frame.style.height = `${Math.ceil(height)}px`; };
  bridge.oninitialized = async () => {
    await bridge.sendToolInput({ arguments: args });
    const forBox = structuredClone(result);
    if (!opts.meta) delete forBox._meta;
    await bridge.sendToolResult(forBox);
  };
  await bridge.connect(new PostMessageTransport(frame.contentWindow, frame.contentWindow));
  frame.srcdoc = resource.text.replace("<head>", `<head><meta http-equiv="Content-Security-Policy" content="${policy(resource._meta?.ui?.csp)}">`);
}

/** The assistant's turn: calls open_post_box and draws its box. */
async function ask(text, args) {
  say("me", text);
  const result = await rpc("tools/call", { name: "open_post_box", arguments: args });
  assistantReads("open_post_box", result);
  sessionStorage.setItem(CHAT, JSON.stringify({ text, args, result }));
  await draw(args, result);
}

const tomorrow = () => new Date(Date.now() + 864e5).toLocaleDateString("en-CA", { timeZone: opts.zone });
const example = { caption: "Three edits that doubled our watch time. Which one would you try first?", platforms: ["instagram", "x"], time: `${tomorrow()}T17:00` };

if (q.has("text")) $("text").value = q.get("text");
$("args").value = JSON.stringify(q.has("args") ? JSON.parse(q.get("args")) : example, null, 1);
$("send").onclick = async () => {
  sessionStorage.removeItem(CHAT);
  sessionStorage.removeItem(STATE);
  $("chat").replaceChildren();
  try { await ask($("text").value, JSON.parse($("args").value)); } catch (e) { say("info", String(e.message)); }
};
document.body.dataset.theme = opts.theme;
document.body.classList.toggle("bare", q.has("bare"));
window.boxHost = { seen, calls, opts };
// Reloading this page is opening an old chat again: the app shows the stored result, and makes no new call.
const old = JSON.parse(sessionStorage.getItem(CHAT) ?? "null");
if (old) { say("me", old.text); await draw(old.args, old.result); } else if (q.has("go")) $("send").click();
