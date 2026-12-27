// A local chat app for looking at the Clip Dash box without Claude or ChatGPT (npm run box:host).
//
//   node scripts/box-host/server.mjs                      the real tools and services on a stand-in, in-memory
//                                                         database with made-up accounts; nothing leaves this computer
//   node scripts/box-host/server.mjs --site=http://127.0.0.1:3100
//                                                         also shows the real approval and drop pages of a local
//                                                         Next server, on the same stand-in database
//   BOX_HOST_KEY=cd_live_... node scripts/box-host/server.mjs --target=http://localhost:3000/api/mcp
//                                                         the MCP server of your own `npm run dev`
//
// /api/mcp refuses every other website (checkOrigin in src/lib/mcp/auth.ts), so a browser page like
// this one cannot call it. This server calls it instead and leaves the browser's Origin out, as
// desktop apps do. The rule itself has no switch: there is nothing that could be turned on in production.
// Other test hosts (MCP Inspector, ext-apps' basic-host) can use http://127.0.0.1:8790/mcp too.
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const here = path.dirname(fileURLToPath(import.meta.url));
const { values: flags } = parseArgs({ options: {
  port: { type: "string", default: "8790" }, target: { type: "string" }, site: { type: "string" },
  // For the stand-in: the key's mode, every platform open, a hosted connection that may see board names, another video.
  mode: { type: "string", default: "prepare" }, preview: { type: "boolean", default: false }, "private-data": { type: "boolean", default: false },
  // The stand-in with "Sign in with Clip Dash" instead of a key: an MCP client signs in through /oauth, then hands
  // its access token to POST /demo-token, and the box works with that connection. Needs --site for the pages.
  "sign-in": { type: "boolean", default: false }, clip: { type: "string" },
} });
const PORT = Number(flags.port);
const ORIGIN = `http://127.0.0.1:${PORT}`;

/** Only programs on this computer: the key and the test data never go anywhere else. */
function localUrl(name) {
  if (!flags[name]) return null;
  const u = new URL(flags[name]);
  if (!["localhost", "127.0.0.1", "[::1]"].includes(u.hostname)) throw new Error(`--${name} must be an address on this computer`);
  return u;
}
const target = localUrl("target");
const site = localUrl("site");
const demo = target ? null : await (await import("./demo.mjs")).startDemo({ origin: ORIGIN, mode: flags.mode, preview: flags.preview, privateData: flags["private-data"], signIn: flags["sign-in"], clip: flags.clip });

const script = (await build({ entryPoints: [path.join(here, "page.mjs")], bundle: true, write: false, format: "esm", target: "es2022", logLevel: "warning" })).outputFiles[0].text;

async function mcp(req, body) {
  const headers = new Headers();
  for (const name of ["content-type", "accept", "mcp-protocol-version", "mcp-method", "mcp-name", "mcp-session-id"]) if (req.headers[name]) headers.set(name, req.headers[name]);
  headers.set("authorization", target ? `Bearer ${process.env.BOX_HOST_KEY ?? ""}` : `Bearer ${demo.key}`);
  const url = target ?? new URL("/api/mcp", ORIGIN);
  const request = new Request(url, { method: "POST", headers, body });
  return target ? fetch(request) : demo.mcp(request);
}

const PAGES = { "/": ["text/html; charset=utf-8", () => fs.readFileSync(path.join(here, "index.html"))], "/box-host.js": ["text/javascript; charset=utf-8", () => script] };

async function answer(req, body) {
  const url = new URL(req.url, ORIGIN);
  if (PAGES[url.pathname] && req.method === "GET") return new Response(PAGES[url.pathname][1](), { headers: { "content-type": PAGES[url.pathname][0] } });
  if (url.pathname === "/mcp" && req.method === "POST") return mcp(req, body);
  const request = () => new Request(url, { method: req.method, headers: Object.entries(req.headers).filter(([k]) => !["host", "connection", "content-length", "transfer-encoding"].includes(k)), ...(body.length > 0 ? { body } : {}) });
  // The chat apps' own servers and desktop apps send no Origin; a page's tools call goes through /mcp above.
  const own = demo && (await demo.handle(url, request));
  if (own) return own;
  if (site) return fetch(new URL(url.pathname + url.search, site), { method: req.method, headers: request().headers, redirect: "manual", ...(body.length > 0 ? { body } : {}) });
  return new Response("Not here", { status: 404 });
}

http.createServer(async (req, res) => {
  // Another website cannot reach this server by pointing its own name at this computer.
  if (![`127.0.0.1:${PORT}`, `localhost:${PORT}`].includes(req.headers.host ?? "")) return void res.writeHead(421).end();
  try {
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const out = await answer(req, Buffer.concat(chunks));
    const headers = Object.fromEntries([...out.headers].filter(([k]) => !["content-encoding", "content-length", "transfer-encoding", "connection"].includes(k)));
    res.writeHead(out.status, headers);
    res.end(Buffer.from(await out.arrayBuffer()));
  } catch (e) {
    console.error(e);
    res.writeHead(500).end(String(e?.message ?? e));
  }
}).listen(PORT, "127.0.0.1", () => console.log(`Clip Dash box host: ${ORIGIN}/  (${target ? `tools of ${target}` : "stand-in database"})`));
