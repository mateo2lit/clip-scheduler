// Run: node --test scripts/test-post-result.mjs
// The screen after a first post only says "live" when the platform has confirmed it.
import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { loadTs } from "./harness.mjs";

const require = createRequire(import.meta.url);
const React = require("react");
const rules = loadTs("src/lib/postingRules.ts");
const lib = loadTs("src/lib/postResult.ts");
const NOW = Date.parse("2026-12-26T12:00:00Z");
const at = (minutes) => new Date(NOW + minutes * 60_000).toISOString();
const row = (over = {}) => ({ id: "p1", title: "My clip", provider: "youtube", status: "posted", scheduled_for: at(-5), platform_post_id: "vid1",
  last_error: null, privacy_status: "public", upload_id: "video", platform_account_id: "a", posted_at: at(0), ig_container_created_at: at(-4), youtube_settings: { is_short: true }, ...over });

const link = ({ href, children, ...rest }) => React.createElement("a", { href, className: rest.className }, children);
const { PostResult } = loadTs("src/components/uploads/PostResult.tsx", { mocks: {
  react: React, "react/jsx-runtime": require("react/jsx-runtime"), "next/link": { __esModule: true, default: link },
  "@/app/login/supabaseClient": { supabase: { storage: { from: () => ({ getPublicUrl: (path) => ({ data: { publicUrl: "/covers/" + path } }) }) } } },
  "./AppNav": { PostsTabs: () => null },
  "@phosphor-icons/react/dist/ssr": new Proxy({}, { get: () => () => null }),
} });

function render(rows, over = {}) {
  return require("react-dom/server").renderToStaticMarkup(React.createElement(PostResult, {
    rows, now: NOW, stalled: false, checkFailed: false, retrying: false, retryError: null, onRetry() {}, onCheckAgain() {}, ...over,
  }));
}

test("live needs the platform's confirmation: no other status says so", () => {
  assert.match(render([row()]), /<h1[^>]*>Your first post is live<\/h1>/);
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
  assert.match(html, />Try again on TikTok</);
  for (const status of ["posted", "ig_processing", "scheduled"]) assert.doesNotMatch(render([row({ status })]), />Try again on/, status);
  assert.match(render([row(), row({ id: "p2", provider: "x", status: "failed", last_error: "x" })]), /Part of your post didn&#x27;t go through/);
  assert.match(render([row({ status: "failed" })], { retryError: "Not retried. YouTube: This video was removed from storage." }), /removed from storage/);
});

test("the first live post leads with the post itself and celebrates once", () => {
  const html = render([row()], { accountNames: new Map([["a", "My channel"]]) });
  assert.match(html, /<canvas.*Your first post is live.*i\.ytimg\.com.*My clip.*My channel/);
  assert.match(html, /See it on YouTube.*Create another post.*Posted videos/);
  assert.equal(html.match(/See it on YouTube/g).length, 1);
  assert.doesNotMatch(html, /Scheduled posts/);
  const { firstView } = loadTs("src/components/uploads/FirstPostCheck.tsx", { mocks: {
    react: React, "react/jsx-runtime": require("react/jsx-runtime"), "@phosphor-icons/react/dist/ssr": {},
  } });
  const seen = new Map();
  const storage = { getItem: (key) => seen.get(key), setItem: (key, value) => seen.set(key, value) };
  assert.equal(firstView(storage, "p1"), true);
  assert.equal(firstView(storage, "p1"), false);
  assert.equal(firstView(storage, "p2"), true);
  for (const other of [{ privacy_status: "private" }, { privacy_status: "unlisted" }, { status: "scheduled" }, { status: "failed" }]) {
    assert.doesNotMatch(render([row(other)]), /<canvas|first post is live/);
  }
  assert.doesNotMatch(render([row({ posted_at: null })]), /<canvas|first post is live/);
  assert.match(render([row({ ig_container_created_at: null })]), /first post is live/, "a missing start time says nothing");
  const slow = render([row({ ig_container_created_at: at(-121) })]);
  assert.doesNotMatch(slow, /<canvas|\blive\b/);
  assert.match(slow, /Waiting for confirmation/);
});

test("saved thumbnails and names are shown throughout, with no thumbnail for text", () => {
  for (const status of ["posting", "failed", "scheduled", "posted"]) {
    const post = row({ provider: "x", status, thumbnail_path: "a.jpg" });
    const opts = { accountNames: new Map([["a", "Studio"]]) };
    assert.match(render([post], opts), /src="\/covers\/a.jpg".*My clip.*Studio/);
    const text = render([{ ...post, upload_id: null }], opts);
    assert.match(text, /My clip.*Studio/);
    assert.doesNotMatch(text, /<img/);
  }
});

test("several accounts have their own links and only affected platforms get retry buttons", () => {
  const html = render([row(), row({ id: "p2", provider: "x", status: "failed", last_error: "fetch failed" })]);
  assert.match(html, /See it on YouTube.*We couldn&#x27;t finish posting your video.*Try again on X/);
  assert.match(html, /href="\/posted"[^>]*>Posted videos/);
  assert.match(html, /href="\/scheduled"[^>]*>Scheduled posts/);
  assert.doesNotMatch(html, /Create another|Try again on YouTube|<canvas/);
  const all = render([row(), row({ id: "p2", provider: "x" })]);
  assert.match(all, /See it on YouTube.*See it on X.*Posted videos/);
});

test("daily limits offer a secondary retry and disconnected accounts lead to Settings", () => {
  const failure = (last_error) => render([row({ status: "failed", last_error })]);
  for (const reason of [rules.DAILY_LIMIT_FAILED_MESSAGE, "uploadLimitExceeded", "quotaExceeded"]) {
    const html = failure(reason);
    assert.match(html, /YouTube&#x27;s daily upload limit has been reached. Try again later./);
    assert.match(html, /text-\[15px\] font-medium leading-\[22px\] text-white/);
    assert.match(html, /<button[^>]*border-white\/15[^>]*>Try again<\/button>.*Scheduled posts/);
    assert.doesNotMatch(html, /bg-gradient|Create another post|quotaExceeded/);
  }
  const busy = render([row({ status: "failed", last_error: "quotaExceeded" })], { retrying: true });
  assert.match(busy, /<button[^>]*disabled=""[^>]*>Trying again<\/button>/);
  for (const reason of ["invalid_grant", rules.ACCOUNT_REMOVED_MESSAGE, rules.reconnectToConfirmMessage("youtube")]) {
    const html = failure(reason);
    assert.match(html, /href="\/settings\?tab=connected"[^>]*>Reconnect your YouTube account/);
    assert.doesNotMatch(html, /<button|Create another post/);
  }
  assert.match(failure(rules.accountRemovedWhileProcessing("youtube")), /Check YouTube first/);
  assert.match(failure("ECONNRESET"), /We couldn&#x27;t finish posting your video/);
  assert.match(failure("503"), /We couldn&#x27;t finish posting your video.*Try again on YouTube/);
  assert.match(failure(rules.MAYBE_POSTED_MESSAGE), /twice/);
});

test("a moved post explains the new local day and time in one sentence", () => {
  const now = new Date(2026, 11, 27, 1).getTime();
  const moved = row({ status: "scheduled", scheduled_for: new Date(2026, 11, 28, 2, 5).toISOString(), last_error: rules.DAILY_LIMIT_MOVED_MESSAGE });
  const line = (minutes) => lib.resultLine(moved, now + minutes * 60_000);
  const time = new Date(moved.scheduled_for).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
  assert.equal(line(0).text, `YouTube's daily upload limit was reached, so ClipDash moved this post to tomorrow at ${time}.`);
  assert.ok(line(1440).text.endsWith(`today at ${time}.`));
  assert.ok(line(-1440).text.endsWith(`28 at ${time}.`));
  assert.match(render([moved], { now }), /rescheduled.*daily upload limit.*moved this post to tomorrow at/);
  assert.doesNotMatch(render([moved]), /time you picked|<canvas/);
});

test("publishing keeps Scheduled posts a plain link, even across several platforms", () => {
  const busy = row({ status: "posting" });
  for (const rows of [[busy], [busy, row({ id: "p2", provider: "tiktok", status: "ig_processing" })], [busy, row({ id: "p2", status: "failed" })]]) {
    const html = render(rows);
    assert.doesNotMatch(html, /bg-gradient/);
    assert.match(html, /href="\/scheduled" class="[^"]*hover:underline[^"]*">Scheduled posts/);
    assert.equal(html.match(/href="\/scheduled"/g).length, 1);
  }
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
  assert.match(stopped, /Check again for an update/);
  assert.match(render(busy), /This can take a few minutes. You can close this page./);
  assert.equal(lib.checkOnReturn(busy, NOW + lib.STOP_ASKING_MS), true);
  assert.equal(lib.checkOnReturn([row({ status: "scheduled", scheduled_for: at(10) })], NOW + lib.STOP_ASKING_MS), true);
  assert.equal(lib.checkOnReturn([row()], NOW + lib.STOP_ASKING_MS), false);
  // Prepared by an AI app: nothing to wait for until a person approved it, then the page looks again.
  const pending = [row({ status: "pending_approval", posted_at: null, platform_post_id: null })];
  assert.equal(lib.nextCheckMs(pending, NOW, NOW), null);
  assert.equal(lib.checkOnReturn(pending, NOW), true);
  assert.match(render(pending), /Your post is waiting for approval.*Review it under Scheduled posts/);
  assert.match(stopped, />Check again</);
});

test("a refresh that failed is said, without calling the post failed", () => {
  const html = render([row({ status: "ig_processing" })], { checkFailed: true });
  assert.match(html, /may be out of date/);
  assert.doesNotMatch(html, /didn&#x27;t go through/);
});
