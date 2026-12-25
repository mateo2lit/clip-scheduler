// Run: node --test scripts/test-x-upload-stream.mjs
// X videos can be up to 512 MB. The uploader used to load the whole file into memory before
// sending it in 4 MB APPEND segments; a large video loaded whole gets a worker run killed for
// memory with no error saved (see CLAUDE.md). It now reads each segment from the stream as it
// goes, the way LinkedIn uploads do. Segment sizes, endpoints and order are unchanged.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import * as platformVersions from "../src/lib/platformVersions.ts";
import { plainModules } from "./harness.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const MB = 1024 * 1024;
const BASE = "https://api.x.com/2/media/upload";

function compile(relative, context) {
  const compiled = ts.transpileModule(fs.readFileSync(path.join(root, relative), "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 }, fileName: relative,
  }).outputText;
  const exports = {};
  const ctx = vm.createContext({ ...context, exports });
  new vm.Script(compiled, { filename: relative }).runInContext(ctx, { timeout: 10000 });
  return exports;
}

function load(fetchImpl, dbCalls = []) {
  const supabaseAdmin = {
    from: (table) => {
      const b = new Proxy({}, { get: (_, p) => (p === "then" ? (r) => r({ error: null }) : (...a) => { dbCalls.push([table, p, ...a]); return b; }) });
      return b;
    },
    storage: { from: () => ({ createSignedUrl: async (p) => ({ data: { signedUrl: `https://storage.test/${p}` }, error: null }) }) },
  };
  const base = {
    Response, Headers, ReadableStream, Uint8Array, ArrayBuffer, Buffer, Blob, FormData, Promise, JSON, Number, Math, Error, Object, Array, String, Date,
    setTimeout: (fn) => setTimeout(fn, 0),
    console: { error() {}, warn() {}, log() {} },
    fetch: (...args) => fetchImpl(...args),
  };
  const linkedin = compile("src/lib/linkedinUpload.ts", {
    ...base,
    require(s) { if (s === "./supabaseAdmin") return { supabaseAdmin }; if (s === "./platformVersions") return platformVersions; throw new Error(`Unmocked import blocked: ${s}`); },
  });
  return compile("src/lib/xUpload.ts", {
    ...base,
    require(s) {
      if (s === "./supabaseAdmin") return { supabaseAdmin };
      if (s === "./x") return { getXAccessToken: async () => ({ accessToken: "at", refreshToken: "rt", expiresAt: new Date(0) }) };
      if (s === "./linkedinUpload") return linkedin;
      if (s === "./freshAccountToken") return plainModules[s];
      throw new Error(`Unmocked import blocked: ${s}`);
    },
  });
}

/** Storage response streaming the file in small network chunks; reading it whole is a test failure. */
function streamedFile(bytes, progress, { contentLength = bytes.byteLength, chunk = 64 * 1024 } = {}) {
  let offset = 0;
  const body = new ReadableStream({
    pull(controller) {
      if (offset >= bytes.byteLength) return controller.close();
      const piece = bytes.slice(offset, offset + chunk);
      offset += piece.byteLength;
      progress.pulled = offset;
      controller.enqueue(piece);
    },
  }, { highWaterMark: 0 });
  const headers = contentLength == null ? {} : { "content-length": String(contentLength) };
  const res = new Response(body, { headers });
  for (const m of ["arrayBuffer", "blob", "text", "json", "bytes"]) {
    res[m] = () => { throw new Error(`storage response read whole with ${m}()`); };
  }
  return res;
}

function fakeX(fileBytes, opts = {}) {
  const calls = [];
  const segments = [];
  const progress = { pulled: 0, maxAhead: 0, appended: 0 };
  const impl = async (url, init = {}) => {
    url = String(url);
    calls.push({ url, method: init.method ?? "GET", init });
    if (url.startsWith("https://storage.test/")) return opts.storage ? opts.storage() : streamedFile(fileBytes, progress, opts);
    if (url === `${BASE}/initialize`) return Response.json({ data: { id: "m1" } });
    if (url === `${BASE}/m1/append`) {
      const media = init.body.get("media");
      const bytes = new Uint8Array(await media.arrayBuffer());
      segments.push({ index: init.body.get("segment_index"), bytes, type: media.type });
      progress.appended += bytes.byteLength;
      progress.maxAhead = Math.max(progress.maxAhead, progress.pulled - progress.appended);
      return new Response(null, { status: 204 });
    }
    if (url === `${BASE}/m1/finalize`) return Response.json({ data: { id: "m1" } });
    if (url === "https://api.x.com/2/tweets") return Response.json({ data: { id: "t1" } });
    throw new Error(`Unexpected request: ${url}`);
  };
  return { impl, calls, segments, progress };
}

const args = { userId: "u", platformAccountId: "a", refreshToken: "r", bucket: "clips", storagePath: "team/v.mp4", tweetText: "hello" };

test("a multi-segment video is sent in 4 MB segments, in order, with the right bytes, read as a stream", async () => {
  const size = 9 * MB + 12345;
  const fileBytes = new Uint8Array(size).map((_, i) => (i * 7) % 251);
  const net = fakeX(fileBytes);
  const x = load(net.impl);
  const out = await x.uploadVideoToX(args);
  assert.equal(out.tweetId, "t1");

  // Same requests, same order as before.
  assert.deepEqual(net.calls.map((c) => `${c.method} ${c.url}`), [
    "GET https://storage.test/team/v.mp4",
    `POST ${BASE}/initialize`,
    `POST ${BASE}/m1/append`, `POST ${BASE}/m1/append`, `POST ${BASE}/m1/append`,
    `POST ${BASE}/m1/finalize`,
    "POST https://api.x.com/2/tweets",
  ]);
  const init = JSON.parse(net.calls[1].init.body);
  assert.deepEqual(init, { total_bytes: size, media_type: "video/mp4", media_category: "tweet_video" });

  assert.deepEqual(net.segments.map((s) => s.index), ["0", "1", "2"]);
  assert.deepEqual(net.segments.map((s) => s.bytes.byteLength), [4 * MB, 4 * MB, size - 8 * MB]);
  assert.ok(net.segments.every((s) => s.type === "video/mp4"));
  let at = 0;
  for (const s of net.segments) {
    assert.ok(Buffer.from(s.bytes).equals(Buffer.from(fileBytes.subarray(at, at + s.bytes.byteLength))), `segment ${s.index} bytes`);
    at += s.bytes.byteLength;
  }
  assert.equal(at, size);

  // Never more than one segment (plus one network chunk) read ahead of what was sent.
  assert.ok(net.progress.maxAhead <= 64 * 1024, `read ahead ${net.progress.maxAhead} bytes`);

  const tweet = JSON.parse(net.calls.at(-1).init.body);
  assert.deepEqual(tweet, { text: "hello", media: { media_ids: ["m1"] } });
});

test("a file of exactly one segment is one APPEND", async () => {
  const net = fakeX(new Uint8Array(4 * MB).fill(3));
  await load(net.impl).uploadVideoToX(args);
  assert.deepEqual(net.segments.map((s) => [s.index, s.bytes.byteLength]), [["0", 4 * MB]]);
});

test("a video that ends before its declared size fails and is never finalized or posted", async () => {
  const net = fakeX(new Uint8Array(5 * MB), { contentLength: 6 * MB });
  await assert.rejects(load(net.impl).uploadVideoToX(args), /Video ended early/);
  assert.ok(!net.calls.some((c) => c.url.endsWith("/finalize") || c.url.endsWith("/tweets")));
});

test("an empty file is refused before X is contacted", async () => {
  const net = fakeX(new Uint8Array(0));
  await assert.rejects(load(net.impl).uploadVideoToX(args), /Video file is empty/);
  assert.equal(net.calls.length, 1);
});

test("a failed download keeps its error", async () => {
  const net = fakeX(new Uint8Array(10), { storage: () => new Response("nope", { status: 404 }) });
  await assert.rejects(load(net.impl).uploadVideoToX(args), /Failed to download video from storage: 404/);
  assert.equal(net.calls.length, 1);
});
