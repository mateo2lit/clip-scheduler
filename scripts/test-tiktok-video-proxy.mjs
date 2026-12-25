// Run: node --test scripts/test-tiktok-video-proxy.mjs
// The link TikTok downloads a post's video from only ever answers as a video.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";
import path from "node:path";
import ts from "typescript";
import { root } from "./harness.mjs";

/** Loads the route with storage answering `upstream` (the harness can only answer JSON). */
function proxy(upstream) {
  const fetched = [];
  const file = "src/app/api/tiktok-video-proxy/route.ts";
  const code = ts.transpileModule(fs.readFileSync(path.join(root, file), "utf8"),
    { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  const exports = {};
  const mocks = { "next/server": {}, "@/lib/supabaseAdmin": { supabaseAdmin: { storage: { from: () => ({ createSignedUrl: async () => ({ data: { signedUrl: "https://storage.test/signed" }, error: null }) }) } } } };
  vm.runInNewContext(code, { exports, Response, Headers, process: { env: { TIKTOK_PROXY_SECRET: "s" } }, require: (m) => mocks[m],
    fetch: async (url, options) => { fetched.push({ url, options }); return upstream; } });
  const get = (query, headers = {}) => exports.GET({ nextUrl: new URL(`https://clipdash.test/api/tiktok-video-proxy?${query}`), headers: new Headers(headers) });
  return { get, fetched };
}

test("video types are kept as they are stored, anything else is served as video/mp4", async () => {
  const types = { "video/mp4": "video/mp4", "video/quicktime": "video/quicktime", "video/webm": "video/webm",
    "text/html": "video/mp4", "image/svg+xml": "video/mp4", "application/octet-stream": "video/mp4" };
  for (const [stored, served] of Object.entries(types)) {
    const { get } = proxy(new Response("bytes", { headers: { "content-type": stored } }));
    const res = await get("token=s&path=t/a.mp4");
    assert.equal(res.status, 200);
    assert.equal(res.headers.get("content-type"), served, stored);
    assert.equal(res.headers.get("x-content-type-options"), "nosniff");
    assert.equal(await res.text(), "bytes");
  }
});

test("TikTok's partial downloads still work", async () => {
  const { get, fetched } = proxy(new Response("by", { status: 206, headers: { "content-type": "video/mp4", "content-range": "bytes 0-1/5", "content-length": "2" } }));
  const res = await get("token=s&path=t/a.mp4", { range: "bytes=0-1" });
  assert.equal(res.status, 206);
  assert.equal(res.headers.get("content-range"), "bytes 0-1/5");
  assert.equal(res.headers.get("content-length"), "2");
  assert.equal(fetched[0].options.headers.Range, "bytes=0-1");
});

test("without the secret nothing is fetched", async () => {
  const { get, fetched } = proxy(null);
  assert.equal((await get("token=x&path=t/a.mp4")).status, 403);
  assert.equal(fetched.length, 0);
});
