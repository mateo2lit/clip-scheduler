// Run: node --test scripts/test-browser-upload.mjs
// The upload with a progress bar sends the same request as supabase-js, and reports progress and errors.
import test from "node:test";
import assert from "node:assert/strict";
import { createClient } from "@supabase/supabase-js";
import { uploadWithProgress } from "../src/lib/browserUpload.ts";

/** Stands in for the browser's XMLHttpRequest; `reply(xhr)` decides how the request ends. */
function fakeXhr(reply) {
  const seen = { headers: {} };
  globalThis.XMLHttpRequest = class {
    upload = {};
    responseText = "";
    open(method, url) { Object.assign(seen, { method, url }); }
    setRequestHeader(name, value) { seen.headers[name.toLowerCase()] = value; }
    send(body) { seen.body = body; queueMicrotask(() => reply(this)); }
  };
  return seen;
}
const options = (over) => ({
  supabaseUrl: "https://project.example", anonKey: "anon", accessToken: "user-token",
  bucket: "clips", path: "team/1-clip.mp4", file: new File(["video"], "clip.mp4", { type: "video/mp4" }),
  onProgress() {}, ...over,
});

test("the request matches the one supabase-js sends for the same upload", async () => {
  const seen = fakeXhr((xhr) => { xhr.status = 200; xhr.onload(); });
  const opts = options();
  await uploadWithProgress(opts);

  let theirs;
  const client = createClient(opts.supabaseUrl, opts.anonKey, {
    accessToken: async () => opts.accessToken,
    global: { fetch: async (url, init) => { theirs = { url: String(url), ...init }; return Response.json({ Id: "1", Key: "k" }); } },
  });
  const { error } = await client.storage.from(opts.bucket).upload(opts.path, opts.file, { cacheControl: "3600", upsert: false });
  assert.equal(error, null);

  assert.equal(seen.method, theirs.method);
  assert.equal(seen.url, theirs.url);
  const headers = new Headers(theirs.headers);
  for (const name of ["authorization", "apikey", "x-upsert"]) assert.equal(seen.headers[name], headers.get(name), name);
  assert.deepEqual([...seen.body.keys()], [...theirs.body.keys()]);
  assert.equal(seen.body.get("cacheControl"), theirs.body.get("cacheControl"));
  assert.equal(await seen.body.get("").text(), "video");
});

test("progress follows the bytes sent", async () => {
  fakeXhr((xhr) => {
    xhr.upload.onprogress({ lengthComputable: true, loaded: 25, total: 100 });
    xhr.upload.onprogress({ lengthComputable: false, loaded: 30, total: 0 });
    xhr.upload.onprogress({ lengthComputable: true, loaded: 100, total: 100 });
    xhr.status = 200;
    xhr.onload();
  });
  const progress = [];
  await uploadWithProgress(options({ onProgress: (f) => progress.push(f) }));
  assert.deepEqual(progress, [0.25, 1]);
});

test("a refused upload shows storage's reason, and a dropped connection says so", async () => {
  fakeXhr((xhr) => { xhr.status = 400; xhr.responseText = JSON.stringify({ message: "The object exceeded the maximum allowed size" }); xhr.onload(); });
  await assert.rejects(uploadWithProgress(options()), /exceeded the maximum allowed size/);
  fakeXhr((xhr) => { xhr.status = 502; xhr.responseText = "<html>"; xhr.onload(); });
  await assert.rejects(uploadWithProgress(options()), /Upload failed \(502\)/);
  fakeXhr((xhr) => xhr.onerror());
  await assert.rejects(uploadWithProgress(options()), /connection dropped/);
});

test("an upload can be cancelled", async () => {
  fakeXhr(() => {});
  globalThis.XMLHttpRequest.prototype.abort = function () { this.onabort(); };
  const abort = new AbortController();
  const upload = uploadWithProgress(options({ signal: abort.signal }));
  abort.abort();
  await assert.rejects(upload, /cancelled/);
});
