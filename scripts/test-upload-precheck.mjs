// Run: node --test scripts/test-upload-precheck.mjs
// Upload page: a video that can't be kept is refused before it is sent, and X text is counted the way X counts it.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { loadTs, root } from "./harness.mjs";

const read = (f) => fs.readFileSync(path.join(root, f), "utf8").replace(/\r\n/g, "\n");
const page = read("src/app/uploads/page.tsx");
const ask = (fetch, timeoutMs) => loadTs("src/lib/uploadPrecheck.ts", { fetch }).uploadRefusal(123, "tok", timeoutMs);

test("a refusal comes back as its message", async () => {
  let sent;
  const message = await ask(async (url, options) => {
    sent = { url, body: JSON.parse(options.body), auth: options.headers.Authorization };
    return Response.json({ ok: false, error: "Storage limit reached" }, { status: 403 });
  });
  assert.equal(message, "Storage limit reached");
  assert.deepEqual(sent, { url: "/api/uploads/check", body: { file_size: 123 }, auth: "Bearer tok" });
});

test("an allowed video goes ahead, and so does one that couldn't be checked", async () => {
  assert.equal(await ask(async () => Response.json({ ok: true })), null);
  assert.equal(await ask(async () => { throw new TypeError("Failed to fetch"); }), null);
  assert.equal(await ask(async () => new Response("<html>", { status: 504 })), null);
  const never = (_url, { signal }) => new Promise((_, reject) => signal.addEventListener("abort", () => reject(new Error("aborted"))));
  assert.equal(await ask(never, 5), null);
});

test("only a 400 or 403 is a refusal; a server error or an unreadable answer lets the upload go on", async () => {
  const answer = (status) => ask(async () => Response.json({ ok: false, error: "the reason" }, { status }));
  for (const status of [400, 403]) assert.equal(await answer(status), "the reason", String(status));
  for (const status of [401, 404, 429, 500, 502, 503]) assert.equal(await answer(status), null, String(status));
  for (const body of ["<html>", "", "null"]) assert.equal(await ask(async () => new Response(body, { status: 403 })), null, body);
});

test("the page asks before it sends the file, and leaving meanwhile stops it", () => {
  const doUpload = page.split("async function doUpload(")[1].split("\n  }\n")[0];
  const order = ["uploadAbort.current = abort;", "await uploadRefusal(file.size,", "if (abort.signal.aborted) return;", "if (refusal) throw new Error(refusal);", "const objectKey =", "await uploadWithProgress("];
  const at = order.map((s) => doUpload.indexOf(s));
  assert.ok(at.every((n, i) => n > (at[i - 1] ?? -1)), at.join());
});

test("X text is counted with X's weights and typing isn't cut at 280 plain characters", () => {
  assert.doesNotMatch(page, /videoCaption\("x", captionInput\)\.length|platformDescOverrides\.x \|\| ""\)\.length/);
  assert.equal(page.match(/xWeightedLength\(videoCaption\("x", captionInput\)\)/g).length, 2);
  assert.equal(page.match(/\{xWeightedLength\(platformDescOverrides\.x \|\| ""\)\}\/280/g).length, 2);
  for (const box of page.split('aria-label="X caption"').slice(1)) assert.doesNotMatch(box.split("/>")[0], /maxLength/);
  assert.match(read("src/components/uploads/TextPostComposer.tsx"), /x: \{ label: "X", limit: 280, countFn: xWeightedLength \}/);
});

test("cancelling interrupts the upload precheck", async () => {
  const controller = new AbortController();
  let signal;
  const {uploadRefusal} = loadTs("src/lib/uploadPrecheck.ts", {
    fetch: (_url, options) => new Promise((_, reject) => {
      signal = options.signal;
      signal.addEventListener("abort", () => reject(new Error("cancelled")));
    }),
  });
  const check = uploadRefusal(123, "test", 10000, controller.signal);
  controller.abort();
  assert.equal(signal.aborted,true);
  assert.equal(await check,null);
});
