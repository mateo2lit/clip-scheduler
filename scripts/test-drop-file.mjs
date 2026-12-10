// Run: node --test scripts/test-drop-file.mjs
import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import { loadTs } from "./harness.mjs";

const d = () => loadTs("src/lib/dropFile.ts");
const session = { filename: "clip.mp4", max_bytes: 10_500_000 };
const TOKEN = "A".repeat(40) + "b-_";

test("a matching video within the limit is accepted", () => {
  assert.equal(d().checkDropFile({ name: "Holiday.MOV", size: 9_000_000 }, session), null);
});

test("non-videos, empty files, oversized files and the wrong family are refused before uploading", () => {
  assert.match(d().checkDropFile({ name: "notes.txt", size: 10 }, session), /isn't a video Clip Dash can post/);
  assert.match(d().checkDropFile({ name: "clip.mp4", size: 0 }, session), /empty/);
  assert.match(d().checkDropFile({ name: "clip.mp4", size: 10_500_001 }, session), /this link accepts up to 10 MB/);
  assert.match(d().checkDropFile({ name: "clip.webm", size: 100 }, session), /expects an MP4 or MOV video/);
});

test("content type falls back to the extension", () => {
  assert.equal(d().contentTypeFor({ name: "a.mov", type: "" }), "video/quicktime");
  assert.equal(d().contentTypeFor({ name: "a.m4v", type: "" }), "video/x-m4v");
  assert.equal(d().contentTypeFor({ name: "a.webm", type: "video/webm" }), "video/webm");
});

test("a WebM link refuses MP4 files, and names without an extension are not videos", () => {
  const webm = { filename: "clip.webm", max_bytes: 1_000_000 };
  assert.match(d().checkDropFile({ name: "clip.mp4", size: 100 }, webm), /expects a WebM video/);
  assert.equal(d().checkDropFile({ name: "clip.WEBM", size: 100 }, webm), null);
  assert.match(d().checkDropFile({ name: "mp4", size: 100 }, webm), /isn't a video/);
  assert.match(d().checkDropFile({ name: "clip.constructor", size: 100 }, webm), /isn't a video/);
});

test("the upload uses the content type the session names, else the file's", () => {
  const file = { name: "a.mov", type: "" };
  assert.deepEqual({ ...d().uploadHeaders({ "Content-Type": "video/mp4" }, file) }, { "Content-Type": "video/mp4" });
  assert.deepEqual({ ...d().uploadHeaders({}, file) }, { "Content-Type": "video/quicktime" });
});

test("only a well-formed token is read from the fragment", () => {
  assert.equal(d().tokenFromHash(`#${TOKEN}`), TOKEN);
  assert.equal(d().tokenFromHash(TOKEN), TOKEN);
  assert.equal(d().tokenFromHash(`#${TOKEN.slice(0, 20)}`), null);
  assert.equal(d().tokenFromHash(""), null);
  assert.equal(d().tokenFromHash(`#${TOKEN}?x=1`), null);
});

function fakeWindow(hash) {
  const calls = [];
  const win = {
    location: { hash, pathname: "/drop", search: "" },
    history: {
      state: { s: 1 },
      replaceState(state, unused, url) {
        calls.push({ state, url });
        win.location.hash = "";
      },
    },
  };
  return { win, calls };
}

test("the capture script moves the token out of the address bar before anything else runs", () => {
  const { DROP_TOKEN_CAPTURE_SCRIPT, takeDropToken } = d();
  const { win, calls } = fakeWindow(`#${TOKEN}`);
  vm.runInNewContext(DROP_TOKEN_CAPTURE_SCRIPT, { window: win });
  assert.equal(win.location.hash, "");
  assert.deepEqual(calls, [{ state: { s: 1 }, url: "/drop" }]);
  // The page then takes it exactly once.
  assert.equal(takeDropToken(win), TOKEN);
  assert.equal(takeDropToken(win), null);
});

test("without the capture script the page reads the fragment itself and clears it", () => {
  const { win, calls } = fakeWindow(`#${TOKEN}`);
  assert.equal(d().takeDropToken(win), TOKEN);
  assert.equal(calls.length, 1);
  assert.equal(win.location.hash, "");
  const empty = fakeWindow("");
  assert.equal(d().takeDropToken(empty.win), null);
  assert.equal(empty.calls.length, 0);
});

test("server errors become plain wording, with a retry only where one can help", () => {
  const { dropProblem } = d();
  const env = (code, details) => ({ ok: false, error: { code, message: "api wording", details } });
  assert.deepEqual({ ...dropProblem(410, env("drop_link_expired")) }, { message: "This upload link has expired. Ask for a new link.", canRetry: false });
  assert.equal(dropProblem(401, env("drop_link_invalid")).canRetry, false);
  assert.match(dropProblem(410, env("drop_link_used")).message, /already been uploaded/);
  const rejected = dropProblem(422, env("upload_rejected", { reason: "it is not an MP4, MOV, M4V or WebM video" }));
  assert.match(rejected.message, /^Clip Dash couldn't accept that file because it is not an MP4, MOV, M4V or WebM video\. .*new link/);
  assert.match(dropProblem(422, env("upload_rejected")).message, /because it could not be checked as a video/);
  assert.equal(rejected.canRetry, false);
  const limited = dropProblem(429, env("rate_limited", { retry_after: 42 }));
  assert.match(limited.message, /Wait 42 seconds/);
  assert.equal(limited.canRetry, true);
  assert.match(dropProblem(429, env("rate_limited", {})).message, /Wait a minute/);
  assert.equal(dropProblem(409, env("upload_completing")).canRetry, true);
  assert.equal(dropProblem(409, env("upload_missing_file")).canRetry, true);
  assert.equal(dropProblem(503, env("rate_limit_unavailable")).canRetry, true);
  assert.equal(dropProblem(403, env("api_access_disabled")).canRetry, false);
  // Unknown or unreadable answers never echo server text.
  const unknown = dropProblem(500, { ok: false, error: { code: "internal_error", message: "request abc" } });
  assert.doesNotMatch(unknown.message, /request abc/);
  assert.equal(unknown.canRetry, true);
  assert.equal(dropProblem(502, null).canRetry, true);
  assert.equal(dropProblem(502, "<html>").canRetry, true);
  assert.match(dropProblem(429, null).message, /Too many tries with this link\. Wait a minute/);
});

test("the page's states move only along the upload flow", () => {
  const { dropReducer } = d();
  const withUrl = { filename: "clip.mp4", max_bytes: 10, team_name: "Team", status: "pending", expires_at: "x", upload: { url: "https://s/u", method: "PUT", headers: {} } };
  const noUrl = { ...withUrl, upload: null };
  let s = dropReducer({ phase: "loading" }, { type: "session", session: withUrl });
  assert.equal(s.phase, "ready");
  assert.equal(dropReducer({ phase: "loading" }, { type: "session", session: noUrl }).phase, "already_uploaded");

  s = dropReducer(s, { type: "file_refused", message: "nope" });
  assert.equal(s.fileError, "nope");
  s = dropReducer(s, { type: "upload_started", fileName: "a.mp4" });
  assert.deepEqual(plainOf(s), { phase: "uploading", fileName: "a.mp4", percent: 0 });
  assert.equal(dropReducer(s, { type: "progress", loaded: 333, total: 1000 }).percent, 33);
  assert.equal(dropReducer(s, { type: "progress", loaded: 5, total: 0 }).percent, 0);
  assert.equal(dropReducer(s, { type: "progress", loaded: 2000, total: 1000 }).percent, 100);
  // A second file while one is uploading is ignored.
  assert.equal(dropReducer(s, { type: "upload_started", fileName: "b.mp4" }).fileName, "a.mp4");
  s = dropReducer(s, { type: "checking" });
  assert.equal(s.phase, "checking");
  assert.equal(dropReducer(s, { type: "done" }).phase, "done");

  const failed = dropReducer(s, { type: "failed", problem: { message: "m", canRetry: true } });
  assert.deepEqual(plainOf(failed), { phase: "error", message: "m", canRetry: true });
  assert.equal(dropReducer(failed, { type: "retry" }).phase, "loading");
  const dead = dropReducer(s, { type: "failed", problem: { message: "m", canRetry: false } });
  assert.equal(dropReducer(dead, { type: "retry" }).phase, "error");
});

function plainOf(x) {
  return JSON.parse(JSON.stringify(x));
}
