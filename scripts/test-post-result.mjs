// Run: node --test scripts/test-post-result.mjs
// The screen after a first post only says "live" when the platform has confirmed it.
import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { loadTs } from "./harness.mjs";

const require = createRequire(import.meta.url);
const React = require("react");
const lib = loadTs("src/lib/postResult.ts");
const NOW = Date.parse("2026-12-26T12:00:00Z");
const at = (minutes) => new Date(NOW + minutes * 60_000).toISOString();
const row = (over = {}) => ({ id: "p1", title: "My clip", provider: "youtube", status: "posted", scheduled_for: at(-5), platform_post_id: "vid1",
  last_error: null, privacy_status: "public", youtube_settings: { is_short: true }, ...over });

function render(rows, over = {}) {
  const link = ({ href, children, ...rest }) => React.createElement("a", { href, className: rest.className }, children);
  const { PostResult } = loadTs("src/components/uploads/PostResult.tsx", { mocks: {
    react: React, "react/jsx-runtime": require("react/jsx-runtime"), "next/link": { __esModule: true, default: link },
    "@phosphor-icons/react/dist/ssr": new Proxy({}, { get: () => () => null }),
  } });
  return require("react-dom/server").renderToStaticMarkup(React.createElement(PostResult, {
    rows, now: NOW, stalled: false, checkFailed: false, retrying: false, retryError: null, onRetry() {}, onCheckAgain() {}, ...over,
  }));
}

test("live needs the platform's confirmation: no other status says so", () => {
  assert.match(render([row()]), /<h1[^>]*>It&#x27;s live<\/h1>/);
  for (const status of ["scheduled", "posting", "ig_processing", "failed", "draft", "something_new"]) {
    const html = render([row({ status, last_error: status === "failed" ? "Unknown error" : null })]);
    assert.doesNotMatch(html, /\blive\b/i, status);
    assert.doesNotMatch(html, /youtube\.com/, `${status}: no link to a post that may not be there`);
  }
  // One platform out and one not is not "It's live" either.
  const mixed = render([row(), row({ id: "p2", provider: "tiktok", status: "ig_processing" })]);
  assert.match(mixed, /Some of your post is live/);
  assert.match(mixed, /can take a few minutes/);
});

test("the link to the post, when there is one", () => {
  assert.match(render([row()]), /href="https:\/\/www\.youtube\.com\/shorts\/vid1"[^>]*>See it on YouTube/);
  assert.doesNotMatch(render([row({ provider: "bluesky", platform_post_id: "at://x" })]), /See it on/);
});

test("a post only its owner can see is not called live", () => {
  for (const r of [row({ privacy_status: "private" }), row({ provider: "tiktok", privacy_status: "SELF_ONLY" })]) {
    const html = render([r]);
    assert.match(html, /<h1[^>]*>It&#x27;s posted<\/h1>/);
    assert.match(html, /Only you can see it/);
    assert.doesNotMatch(html, /\blive\b/i);
  }
  assert.match(render([row({ privacy_status: "unlisted" })]), /Only people with the link/);
});

test("a failure shows the plain reason and Retry; nothing else does", () => {
  const html = render([row({ provider: "tiktok", status: "failed", last_error: '403 {"error":{"code":"spam_risk_too_many_posts"}}' })]);
  assert.match(html, /didn&#x27;t go through/);
  assert.match(html, /daily posting limit/);
  assert.doesNotMatch(html, /spam_risk/);
  assert.match(html, />Retry</);
  for (const status of ["posted", "ig_processing", "scheduled"]) assert.doesNotMatch(render([row({ status })]), />Retry</, status);
  assert.match(render([row(), row({ id: "p2", provider: "x", status: "failed", last_error: "x" })]), /Part of your post didn&#x27;t go through/);
  assert.match(render([row({ status: "failed" })], { retryError: "Not retried. YouTube: This video was removed from storage." }), /removed from storage/);
});

test("the next post is always one click away", () => {
  for (const status of ["posted", "ig_processing", "scheduled", "failed"]) assert.match(render([row({ status })]), /href="\/uploads"[^>]*>Schedule your next one/);
});

test("a post set for later says when", () => {
  const html = render([row({ status: "scheduled", scheduled_for: at(26 * 60) })]);
  assert.match(html, /Your post is scheduled/);
  assert.match(html, /Tomorrow|Sun|Mon/);
  assert.match(render([row({ status: "scheduled", scheduled_for: at(0) })]), /Publishing your post/);
});

test("it keeps asking while something is processing, less and less often, and then stops", () => {
  const busy = [row({ status: "ig_processing" })];
  const wait = (rows, minutes) => lib.nextCheckMs(rows, NOW - minutes * 60_000, NOW);
  assert.equal(wait(busy, 0), 5_000);
  assert.equal(wait(busy, 5), 15_000);
  assert.equal(wait(busy, 20), 60_000);
  assert.equal(wait(busy, 30), null);
  assert.equal(wait([row()], 0), null, "finished");
  assert.equal(wait([row({ status: "failed" })], 0), null, "failed");
  assert.equal(wait([row({ status: "scheduled", scheduled_for: at(24 * 60) })], 0), null, "not due for a day");
  assert.equal(wait([row({ status: "scheduled", scheduled_for: at(10) })], 0), 60_000, "due soon");
  const stopped = render(busy, { stalled: true });
  assert.match(stopped, /longer than usual/);
  assert.match(stopped, />Check again</);
});

test("a refresh that failed is said, without calling the post failed", () => {
  const html = render([row({ status: "ig_processing" })], { checkFailed: true });
  assert.match(html, /may be out of date/);
  assert.doesNotMatch(html, /didn&#x27;t go through/);
});
