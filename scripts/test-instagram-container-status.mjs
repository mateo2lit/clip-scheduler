// Run: node --test scripts/test-instagram-container-status.mjs
// The worker checks an Instagram container each minute and publishes it once FINISHED. Every
// other status used to count as "still processing", including PUBLISHED (a run that published
// but died before saving) and EXPIRED (Instagram dropped it). Both then sat until the
// 10-minute timeout failed the post, and a retry of a PUBLISHED one posted it twice.
// PUBLISHED is now treated as posted without publishing again; EXPIRED fails with a readable
// message. FINISHED, IN_PROGRESS and ERROR behave as before.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import * as postErrors from "../src/lib/postErrorMessages.ts";
import * as platformVersions from "../src/lib/platformVersions.ts";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function load(fetchImpl) {
  const relative = "src/lib/instagramUpload.ts";
  const compiled = ts.transpileModule(fs.readFileSync(path.join(root, relative), "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 }, fileName: relative,
  }).outputText;
  const exports = {};
  const context = vm.createContext({
    AbortSignal, clearTimeout,
    exports, Response, URLSearchParams, Promise, JSON, Error, Object, String, encodeURIComponent, setTimeout,
    console: { error() {}, warn() {}, log() {} },
    fetch: (...args) => fetchImpl(...args),
    require(s) {
      if (s === "./supabaseAdmin") return { supabaseAdmin: {} };
      if (s === "./platformVersions") return platformVersions;
      throw new Error(`Unmocked import blocked: ${s}`);
    },
  });
  new vm.Script(compiled, { filename: relative }).runInContext(context, { timeout: 30000 });
  return exports;
}

function fakeGraph(statusBody) {
  const calls = [];
  const impl = async (url, init = {}) => {
    url = String(url);
    calls.push({ url, method: init.method ?? "GET" });
    if (url.includes("/c1?fields=status_code")) return Response.json(statusBody);
    if (url.endsWith("/ig1/media_publish")) return Response.json({ id: "m1" });
    if (url.includes("/m1?fields=permalink")) return Response.json({ permalink: "https://instagram.test/p/1" });
    throw new Error(`Unexpected request: ${url}`);
  };
  return { impl, calls };
}

const args = { containerId: "c1", igUserId: "ig1", accessToken: "tok" };
const plain = (o) => JSON.parse(JSON.stringify(o));
const published = (calls) => calls.some((c) => c.url.endsWith("/media_publish"));

test("FINISHED: publishes once and returns the media id and permalink (unchanged)", async () => {
  const g = fakeGraph({ status_code: "FINISHED" });
  const r = await load(g.impl).checkAndPublishInstagramContainer(args);
  assert.deepEqual(plain(r), { status: "posted", instagramMediaId: "m1", permalink: "https://instagram.test/p/1" });
  assert.equal(g.calls.filter((c) => c.url.endsWith("/media_publish")).length, 1);
});

test("IN_PROGRESS: still processing, nothing published (unchanged)", async () => {
  const g = fakeGraph({ status_code: "IN_PROGRESS" });
  const r = await load(g.impl).checkAndPublishInstagramContainer(args);
  assert.deepEqual(plain(r), { status: "processing" });
  assert.ok(!published(g.calls));
});

test("ERROR: fails with Instagram's status (unchanged)", async () => {
  const g = fakeGraph({ status_code: "ERROR", status: "Error: bad codec" });
  const r = await load(g.impl).checkAndPublishInstagramContainer(args);
  assert.deepEqual(plain(r), { status: "error", rejected: true, error: "Instagram media processing failed: Error: bad codec" });
  assert.ok(!published(g.calls));
});

test("PUBLISHED: already on Instagram, so it counts as posted and is not published again", async () => {
  const g = fakeGraph({ status_code: "PUBLISHED" });
  const r = await load(g.impl).checkAndPublishInstagramContainer(args);
  assert.equal(r.status, "posted");
  assert.ok(!published(g.calls), "must not publish a second time");
});

test("EXPIRED: fails now with a readable message that does not ask the user to reconnect", async () => {
  const g = fakeGraph({ status_code: "EXPIRED" });
  const r = await load(g.impl).checkAndPublishInstagramContainer(args);
  assert.equal(r.status, "error");
  assert.ok(!published(g.calls));
  // The worker sends a reconnect email for errors containing these words; this is not a login problem.
  assert.doesNotMatch(r.error, /expired|reconnect|not connected/);
  const shown = postErrors.humanizePostError("instagram", r.error);
  assert.equal(shown, r.error, "shown to the user as written");
  assert.ok(shown.length <= 80);
});
