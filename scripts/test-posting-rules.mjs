// Run: node --test scripts/test-posting-rules.mjs
// The rules the posting worker and the scheduled-posts routes share (src/lib/postingRules.ts),
// and the text rules for Bluesky and LinkedIn.
import test from "node:test";
import assert from "node:assert/strict";
import * as rules from "../src/lib/postingRules.ts";
import { blueskyTextProblem, shortenForBluesky } from "../src/lib/blueskyCaption.ts";
import { humanizePostError } from "../src/lib/postErrorMessages.ts";
import { loadTs } from "./harness.mjs";

const NOW = Date.parse("2026-12-25T12:00:00Z");
const ago = (min) => new Date(NOW - min * 60_000).toISOString();

test("a time is past only after a five-minute grace", () => {
  assert.equal(rules.isPastTime(ago(4), NOW), false);
  assert.equal(rules.isPastTime(ago(6), NOW), true);
  assert.equal(rules.isPastTime(ago(-60), NOW), false);
});

test("Retry checks on an upload the platform still holds, and re-sends one it rejected", () => {
  const post = (over) => ({ provider: "tiktok", ig_container_id: "pub-1", last_error: "Still processing at TikTok.", ...over });
  assert.equal(rules.retryMode(post()), "recheck");
  assert.equal(rules.retryMode(post({ provider: "youtube", last_error: "YouTube Short processing timed out — please check YouTube Studio" })), "recheck");
  assert.equal(rules.retryMode(post({ ig_container_id: null })), "resend");
  assert.equal(rules.retryMode(post({ provider: "linkedin" })), "resend");
  for (const last_error of ["TikTok publish failed: spam_risk", "YouTube processing failed: transcodeFailed",
    "Instagram media processing failed: bad", "Instagram dropped the video before it was published. Retry the post."]) {
    assert.equal(rules.retryMode(post({ last_error })), "resend", last_error);
  }
});

test("reconnect errors are recognised in each platform's own words; others are not", () => {
  for (const m of ["youtube not connected for x", "invalid_grant", "LinkedIn post failed: 401 EXPIRED_ACCESS_TOKEN",
    'X token refresh failed: 400 {"error":"invalid_request"}', 'x {"error":{"code": 190}}', "Token has been revoked"]) {
    assert.equal(rules.isReconnectError(m), true, m);
  }
  for (const m of ["X token refresh failed: 503", "X token refresh failed: 401 invalid_client", "fetch failed", rules.ACCOUNT_REMOVED_MESSAGE,
    rules.accountRemovedWhileProcessing("tiktok"), rules.stillProcessingMessage("youtube"), rules.couldNotConfirmMessage("x"), null]) {
    assert.equal(rules.isReconnectError(m), false, String(m));
  }
});

test("the messages reach the user whole on the Scheduled page", () => {
  for (const p of ["youtube", "tiktok", "instagram", "bluesky"]) {
    for (const m of [rules.stillProcessingMessage(p), rules.couldNotConfirmMessage(p), rules.reconnectToConfirmMessage(p), rules.ACCOUNT_REMOVED_MESSAGE]) {
      assert.equal(humanizePostError(p, m), m);
    }
  }
});

test("slow processing rows take turns and never crowd out recent ones", () => {
  const slow = Array.from({ length: 7 }, (_, i) => ({ id: `s${i}`, ig_container_created_at: ago(60) }));
  const fresh = Array.from({ length: 6 }, (_, i) => ({ id: `f${i}`, ig_container_created_at: ago(6 - i) }));
  const seen = new Set();
  for (let minute = 0; minute <= 5; minute++) {
    const picked = rules.pickProcessingRows([...slow, ...fresh], NOW + minute * 60_000).map((r) => r.id);
    assert.deepEqual(picked.slice(0, 5), ["f0", "f1", "f2", "f3", "f4"]);
    assert.equal(picked.filter((id) => id.startsWith("s")).length, minute % 5 === 0 ? 5 : 0);
    picked.forEach((id) => seen.add(id));
  }
  for (const s of slow) assert.ok(seen.has(s.id), s.id);
});

test("captions leave out the placeholder title and empty parts", () => {
  assert.equal(rules.joinCaption("Untitled Clip", "Hello"), "Hello");
  assert.equal(rules.joinCaption("Title", " Hello "), "Title\n\nHello");
  assert.equal(rules.joinCaption(null, null), "");
});

test("YouTube text rules", () => {
  assert.equal(rules.youtubeTextProblem("ok", "ok"), null);
  assert.match(rules.youtubeTextProblem("x".repeat(101), ""), /100 characters.*101/);
  assert.match(rules.youtubeTextProblem("I <3 this", ""), /< or >/);
  assert.match(rules.youtubeTextProblem("t", "é".repeat(2600)), /too long/);
});

test("YouTube text already scheduled is made acceptable", () => {
  const out = rules.cleanYouTubeText(`I <3 ${"x".repeat(120)}`, "é".repeat(2600));
  assert.equal(rules.youtubeTextProblem(out.title, out.description), null);
  assert.ok(out.title.startsWith("I \u20393"));
  assert.deepEqual(rules.cleanYouTubeText("Fine", "ok"), { title: "Fine", description: "ok" });
});

test("the YouTube limit resets at midnight Pacific, also when the clocks change", () => {
  const at = (iso) => new Date(rules.nextPacificMidnight(Date.parse(iso))).toISOString();
  assert.equal(at("2026-12-25T18:00:00Z"), "2026-12-26T08:00:00.000Z");
  assert.equal(at("2026-07-01T06:59:30Z"), "2026-07-01T07:00:00.000Z");
  assert.equal(at("2026-11-01T07:30:00Z"), "2026-11-02T08:00:00.000Z", "25-hour day");
  assert.equal(at("2027-03-14T09:00:00Z"), "2027-03-15T07:00:00.000Z", "23-hour day");
});

test("Bluesky: 300 characters as people count them", () => {
  assert.equal(blueskyTextProblem("👨‍👩‍👧".repeat(100)), null);
  assert.equal(blueskyTextProblem("a".repeat(300)), null);
  assert.match(blueskyTextProblem("a".repeat(301)), /This one is 301/);
  assert.equal(shortenForBluesky("a".repeat(300)), "a".repeat(300));
});

test("Bluesky: a longer caption is cut between words, with an ellipsis, and then fits", () => {
  const out = shortenForBluesky(`${"word ".repeat(58)}https://example.test/a-long-link`);
  assert.equal(blueskyTextProblem(out), null);
  assert.ok(out.endsWith("word…"), out.slice(-20));
  const solid = shortenForBluesky("é".repeat(400));
  assert.equal(solid, `${"é".repeat(299)}…`);
  assert.equal(blueskyTextProblem(shortenForBluesky("👨‍👩‍👧‍👦".repeat(299))), null, "the byte limit counts too");
});

const { escapeLinkedInText } = loadTs("src/lib/linkedinUpload.ts", { mocks: { "./supabaseAdmin": { supabaseAdmin: {} } } });

test("LinkedIn: reserved characters are escaped", () => {
  assert.equal(escapeLinkedInText("New (part 2) is <live>"), "New \\(part 2\\) is \\<live\\>");
  assert.equal(escapeLinkedInText("a_b *c* ~d~ {e} [f] g|h \\ @me"), "a\\_b \\*c\\* \\~d\\~ \\{e\\} \\[f\\] g\\|h \\\\ \\@me");
  assert.equal(escapeLinkedInText("plain, text: ok! émoji 🎉"), "plain, text: ok! émoji 🎉");
});

test("LinkedIn: hashtags and mentions keep working; other # and @ are plain text", () => {
  assert.equal(escapeLinkedInText("#gaming and #été\n#2026goals"), "#gaming and #été\n#2026goals");
  assert.equal(escapeLinkedInText("C# is #1 https://a.test/p#top"), "C\\# is \\#1 https://a.test/p\\#top");
  assert.equal(escapeLinkedInText("Hi @[Ann Lee](urn:li:person:a-B_1)!"), "Hi @[Ann Lee](urn:li:person:a-B_1)!");
});

test("TikTok bio links use the public video id, and there is no link without one", async () => {
  const { resolvePostPermalink } = await import("../src/lib/bioHelpers.ts");
  const acct = { profile_name: "My Display Name" };
  assert.equal(resolvePostPermalink("tiktok", "7441234567890123456", acct), "https://www.tiktok.com/@_/video/7441234567890123456");
  assert.equal(resolvePostPermalink("tiktok", "v_pub_url~v2-1.744", acct), null);
});
