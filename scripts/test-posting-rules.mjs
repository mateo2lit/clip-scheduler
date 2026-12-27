// Run: node --test scripts/test-posting-rules.mjs
// The rules the posting worker and the scheduled-posts routes share (src/lib/postingRules.ts),
// and the text rules for Bluesky and LinkedIn.
import test from "node:test";
import assert from "node:assert/strict";
import * as rules from "../src/lib/postingRules.ts";
import { blueskyTextProblem, shortenForBluesky } from "../src/lib/blueskyCaption.ts";
import { humanizePostError } from "../src/lib/postErrorMessages.ts";
import { loadTs } from "./harness.mjs";
import { fakeSupabase } from "./fakeSupabase.mjs";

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

test("a post cut off by a disconnect may be live: without the platform's id a retry asks first", () => {
  const gone = { last_error: rules.accountRemovedWhileProcessing("youtube"), provider: "youtube" };
  assert.equal(rules.retryNeedsConfirm({ ...gone, ig_container_id: null }), true);
  assert.equal(rules.retryNeedsConfirm({ ...gone, ig_container_id: "vid" }), false, "with it, the retry only asks YouTube");
  assert.equal(rules.retryNeedsConfirm({ provider: "x", ig_container_id: "m", last_error: rules.accountRemovedWhileProcessing("x") }), false, "X only held the video");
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
    assert.deepEqual(picked.filter((id) => id.startsWith("f")), ["f0", "f1", "f2", "f3", "f4"]);
    const slowPicked = picked.filter((id) => id.startsWith("s"));
    assert.equal(slowPicked.length, minute % 5 === 0 ? 5 : 0);
    assert.deepEqual(picked.slice(0, slowPicked.length), slowPicked, "first, so a busy queue can't use up their time");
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

test("a brief error is a lost connection, an outage or a rate limit, never a refusal or a dead login", () => {
  for (const m of ["fetch failed", "read ECONNRESET", "X media INIT failed: 503 x", "Failed to download video from storage: 502",
    "Failed to fetch video from signed URL. status=503 Service Unavailable", "X token refresh failed: no answer within 20 seconds", "Instagram container creation failed: 429 {}"]) {
    assert.equal(rules.isBriefError(m), true, m);
  }
  for (const m of ["X media INIT failed: 400 bad", "Video file is empty", "invalid_grant", "Upload row not found for upload_id=503", "TikTok upload init error: spam_risk - 429 tries", "X media INIT failed: 429 UsageCapExceeded", null]) {
    assert.equal(rules.isBriefError(m), false, String(m));
  }
});

test("the tries are counted on the post itself, and its message asks nobody to reconnect", () => {
  assert.equal(rules.briefRetriesSoFar(null), 0);
  assert.equal(rules.briefRetriesSoFar(rules.DAILY_LIMIT_MOVED_MESSAGE), 0);
  assert.equal(rules.briefRetriesSoFar(rules.briefRetryMessage(2)), 2);
  assert.equal(rules.isReconnectError(rules.briefRetryMessage(1)), false);
  assert.equal(rules.isReconnectError(rules.PLAN_ENDED_MESSAGE), false);
});

test("an answer that was lost or can't be read leaves the outcome unknown; a refusal doesn't", () => {
  for (const m of ["fetch failed", "Facebook video upload failed: 502 x", "Backend Error", "The service is currently unavailable.", "Premature close", "write EPIPE", "X tweet post did not return tweet id", "Unexpected token < in JSON at position 0"]) {
    assert.equal(rules.outcomeUnknown(m), true, m);
  }
  for (const m of ["Facebook video upload failed: 400 x", "LinkedIn post creation failed: 422 duplicate"]) assert.equal(rules.outcomeUnknown(m), false, m);
});

test("a retry asks first only when it could publish a post that is already live", () => {
  const ask = (provider, over = {}) => rules.retryNeedsConfirm({ provider, ig_container_id: null, last_error: rules.MAYBE_POSTED_MESSAGE, ...over });
  for (const p of ["youtube", "tiktok", "facebook", "linkedin", "x", "pinterest", "bluesky"]) assert.equal(ask(p), true, p);
  for (const p of ["x", "pinterest", "bluesky"]) assert.equal(ask(p, { ig_container_id: "m" }), true, `${p} can't say whether it went out`);
  for (const p of ["youtube", "tiktok", "instagram"]) assert.equal(ask(p, { ig_container_id: "m" }), false, `${p} is only asked`);
  assert.equal(ask("facebook", { last_error: rules.UPLOAD_STOPPED_MESSAGE }), true);
  assert.equal(ask("facebook", { last_error: "Facebook video upload failed: 400" }), false);
});

test("a disconnected account sends people to look only where a post could be", () => {
  for (const p of ["youtube", "tiktok", "instagram"]) assert.match(rules.accountRemovedWhileProcessing(p), /Check \w+ first/);
  for (const p of ["x", "pinterest", "bluesky"]) {
    assert.doesNotMatch(rules.accountRemovedWhileProcessing(p), /[Cc]heck/);
    assert.equal(rules.isReconnectError(rules.accountRemovedWhileProcessing(p)), false);
  }
});

test("X and Pinterest uploads are checked again on Retry until the platform is done with them", () => {
  for (const provider of ["x", "pinterest"]) {
    assert.equal(rules.processingTimedOut(provider, ago(59), NOW), false);
    assert.equal(rules.processingTimedOut(provider, ago(61), NOW), true);
    assert.equal(rules.retryMode({ provider, ig_container_id: "m", last_error: rules.stillProcessingMessage(provider) }), "recheck");
  }
  assert.equal(rules.retryMode({ provider: "x", ig_container_id: "m", last_error: "X couldn't process the video: bad" }), "resend");
});

test("one item that breaks doesn't stop the others", async () => {
  const done = [];
  const left = await rules.runLimited([1, 2, 3, 4], { limit: 2, keysOf: () => [], mayStart: () => true }, async (n) => {
    if (n === 1) throw new Error("boom");
    await new Promise((r) => setTimeout(r, 2));
    done.push(n);
  });
  assert.deepEqual(done, [2, 3, 4]);
  assert.deepEqual(left, []);
});

test("a file is removed only after the upload is marked and looked at again; otherwise the mark is taken back", async () => {
  const run = async ({ needed = false, removeError = null, deleted = false } = {}) => {
    const log = [];
    const d = fakeSupabase({ uploads: [{ id: "up", storage_deleted: deleted }] });
    const db = { from: d.client.from, storage: { from: () => ({ remove: async (paths) => {
      log.push(`remove ${paths}, marked ${d.tables.uploads[0].storage_deleted}`);
      if (removeError instanceof Error) throw removeError;
      return { error: removeError };
    } }) } };
    const removed = await rules.removeUploadFile(db, { id: "up", bucket: "b", path: "x.mp4" }, async () => {
      log.push(`look, marked ${d.tables.uploads[0].storage_deleted}`);
      return !needed;
    });
    return { removed, log, marked: d.tables.uploads[0].storage_deleted };
  };
  assert.deepEqual(await run(), { removed: true, log: ["look, marked true", "remove x.mp4, marked true"], marked: true });
  assert.deepEqual(await run({ needed: true }), { removed: false, log: ["look, marked true"], marked: false });
  for (const removeError of [{ message: "down" }, new Error("fetch failed")]) {
    const r = await run({ removeError });
    assert.deepEqual([r.removed, r.marked], [false, false]);
  }
  assert.deepEqual(await run({ deleted: true }), { removed: false, log: [], marked: true }, "somebody else is deleting it");
});
