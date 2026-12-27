// Run: node --experimental-strip-types scripts/test-post-error-messages.mjs
//
// A missing OAuth scope arrives as HTTP 401 and was falling through to the
// generic "authentication failed - reconnect". That is actively misleading: the
// token is fine, and reconnecting cannot help until the app requests the scope.
// It cost a real debugging session — the user reconnected repeatedly because the
// message told them to.

import test from "node:test";
import assert from "node:assert/strict";
import { humanizePostError } from "../src/lib/postErrorMessages.ts";
import * as rules from "../src/lib/postingRules.ts";
import { RENDER_FAILED_MESSAGE } from "../src/lib/renderGate.ts";

/** One node:test test per check: equal to `expected`, or `expected(actual)` is true. */
function check(label, actual, expected) {
  test(label, () => {
    if (typeof expected === "function") assert.ok(expected(actual), `got ${JSON.stringify(actual)}`);
    else assert.equal(actual, expected);
  });
}

// --- The real production error --------------------------------------------
const REAL =
  `Pinterest pin creation failed: 401 {"code":3,"message":"Your token does not have ` +
  `sufficient permissions to perform this operation. Please ensure your token is ` +
  `authorized with the correct set of scopes. Missing: ['boards:write']"}`;

check(
  "scope error names the missing permission",
  humanizePostError("pinterest", REAL),
  (s) => s.includes("boards:write")
);
check(
  "scope error says permission, not authentication",
  humanizePostError("pinterest", REAL),
  (s) => /permission/i.test(s) && !/authentication failed/i.test(s)
);
check(
  "scope error still tells the user to reconnect",
  humanizePostError("pinterest", REAL),
  (s) => /reconnect/i.test(s)
);
check(
  "scope error is one short line",
  humanizePostError("pinterest", REAL),
  (s) => s.length <= 90 && !s.includes("\n")
);

// --- Scope errors without a parseable scope name --------------------------
check(
  "generic insufficient-permission 401 is still recognised",
  humanizePostError("pinterest", '401 {"message":"Your token does not have sufficient permissions"}'),
  (s) => /permission/i.test(s) && /reconnect/i.test(s)
);

// --- A real expired token must NOT be relabelled as a scope problem -------
check(
  "plain 401 still reads as authentication failure",
  humanizePostError("pinterest", "Pinterest pin creation failed: 401 Unauthorized"),
  "Pinterest authentication failed — reconnect"
);
check(
  "revoked token message is unchanged",
  humanizePostError("pinterest", "Token has been revoked"),
  "Pinterest disconnected — reconnect in Settings"
);

// --- Other status codes unaffected ----------------------------------------
check("403 unchanged", humanizePostError("pinterest", "403 forbidden"), "Pinterest permission denied");
check("404 unchanged", humanizePostError("pinterest", "404 not found"), "Pinterest resource not found");
check("500 unchanged", humanizePostError("pinterest", "500 oops"), "Pinterest had a server error — retry the post");
check("empty error unchanged", humanizePostError("pinterest", ""), "Failed");

// --- Pinterest Trial access ------------------------------------------------
// Arrives as 403 and fell through to "Pinterest permission denied", which reads
// like a board/account permission problem. It is neither: the developer app is
// not approved for production, and no amount of reconnecting or re-permissioning
// the account will change that.
const TRIAL =
  `Pinterest pin creation failed: 403 {"code":29,"message":"Apps with Trial access ` +
  `may not create Pins in production https://api.pinterest.com - use API Sandbox ` +
  `https://api-sandbox.pinterest.com instead."}`;

check(
  "trial-access error mentions Standard access",
  humanizePostError("pinterest", TRIAL),
  (s) => /standard access/i.test(s)
);
check(
  "trial-access error does not read as a generic permission denial",
  humanizePostError("pinterest", TRIAL),
  (s) => s !== "Pinterest permission denied"
);
check(
  "trial-access error does not tell the user to reconnect",
  humanizePostError("pinterest", TRIAL),
  (s) => !/reconnect/i.test(s)
);
check(
  "trial-access error is one short line",
  humanizePostError("pinterest", TRIAL),
  (s) => s.length <= 90 && !s.includes("\n")
);
check(
  "an ordinary pinterest 403 is still a permission denial",
  humanizePostError("pinterest", "403 forbidden"),
  "Pinterest permission denied"
);

// --- Works for any provider, not just Pinterest ---------------------------
check(
  "scope handling is provider-agnostic",
  humanizePostError("tiktok", `401 {"message":"insufficient scopes. Missing: ['video.publish']"}`),
  (s) => s.startsWith("TikTok") && s.includes("video.publish")
);

// --- Meta: only code 190 is a bad login ------------------------------------
// Real error from 2026-10-12: a trial reel on an account below Instagram's follower
// minimum. It is an OAuthException (code 10), and "login expired - reconnect" sent the
// user through three reconnects that could never help.
const IG_TRIAL_REEL =
  `Instagram container creation failed: 400 {"error":{"message":"Application does not have permission for this action",` +
  `"type":"OAuthException","code":10,"error_subcode":2207081,"is_transient":false,` +
  `"error_user_title":"Trial Reel Not Enough Followers","error_user_msg":"The instagram account does not meet the trial reel follower requirement to create trial reels.","fbtrace_id":"x"}}`;
check("trial reel follower minimum is explained, not a reconnect", humanizePostError("instagram", IG_TRIAL_REEL),
  (s) => s.includes("trial reels") && !/reconnect/i.test(s));

const EXPIRED =
  `Instagram container creation failed: 400 {"error":{"message":"Error validating access token: Session has expired on Friday, 28-Aug-26 23:53:23 PDT.",` +
  `"type":"OAuthException","code":190,"error_subcode":0}}`;
check("a real expired Meta login still says reconnect", humanizePostError("instagram", EXPIRED), "Instagram login expired — reconnect in Settings");

const OTHER_190 = `Facebook video upload failed: 400 {"error":{"message":"Malformed access token","type":"OAuthException","code":190}}`;
check("any code 190 is a login problem", humanizePostError("facebook", OTHER_190), "Facebook login expired — reconnect in Settings");

// Real error from 2026-10-14: the same Facebook profile was connected to a second Clip Dash
// account with only one Page ticked, which removed the other Page from the app's access.
// Also code 190, but the login was valid and never expiring.
const PAGE_UNTICKED =
  `Facebook video upload failed: 400 {"error":{"message":"Any of the pages_read_engagement, pages_manage_metadata,\\n` +
  `        pages_read_user_content, pages_manage_ads, pages_show_list or\\n        pages_messaging permission(s) must be granted before impersonating a\\n` +
  `        user's page.","type":"OAuthException","code":190,"fbtrace_id":"x"}}`;
check("a Page removed from Facebook's Page list is not called an expired login", humanizePostError("facebook", PAGE_UNTICKED),
  (s) => /page/i.test(s) && !/expired/i.test(s) && /selected/i.test(s));
check("the Page message is one short line", humanizePostError("facebook", PAGE_UNTICKED), (s) => s.length <= 90 && !s.includes("\n"));

const USER_MSG =`Facebook video upload failed: 400 {"error":{"message":"(#100) Invalid parameter","type":"OAuthException","code":100,` +
  `"error_user_title":"Video too short","error_user_msg":"Your video must be at least 1 second long."}}`;
check("Meta's own message is shown when it gives one", humanizePostError("facebook", USER_MSG), "Facebook: Your video must be at least 1 second long.");

// --- TikTok: each limit and refusal has its own message ---------------------
const ttInit = (code) => `TikTok upload init failed: 403 {"error":{"code":"${code}","message":"","log_id":"2026429"}}`;
check("TikTok's daily limit is not called spam", humanizePostError("tiktok", ttInit("spam_risk_too_many_posts")),
  (s) => /daily posting limit/.test(s) && !/spam/i.test(s));
check("TikTok's limit for the whole app has its own message", humanizePostError("tiktok", ttInit("reached_active_user_cap")), (s) => /daily limit/.test(s));
check("a real TikTok spam flag still says so", humanizePostError("tiktok", ttInit("spam_risk")), "TikTok flagged the post as spam");
check("a blocked TikTok account is named", humanizePostError("tiktok", ttInit("spam_risk_user_banned_from_posting")), (s) => /blocked this account/.test(s));
check("a TikTok privacy mismatch is explained", humanizePostError("tiktok", ttInit("privacy_level_option_mismatch")), (s) => /privacy/.test(s));
check("TikTok refusing our video address is our problem", humanizePostError("tiktok", ttInit("url_ownership_unverified")), (s) => /our side/.test(s) && /support/.test(s) && !/permission/.test(s));
check("a TikTok fail reason is not cut off", humanizePostError("tiktok", "TikTok publish failed: duration_check_failed"), "TikTok rejected the video length");
check("digits inside an id are not a rate limit", humanizePostError("tiktok", 'TikTok upload init failed: 403 {"log_id":"2026429111"}'), "TikTok permission denied");

// --- YouTube: why it rejected a video ----------------------------------------
check("YouTube length", humanizePostError("youtube", "YouTube processing failed: length"), (s) => /too long/.test(s));
check("YouTube duplicate", humanizePostError("youtube", "YouTube processing failed: duplicate"), (s) => /duplicate/.test(s));
check("YouTube codec", humanizePostError("youtube", "YouTube processing failed: codec"), (s) => /MP4/.test(s));
check("an unknown YouTube reason stays short", humanizePostError("youtube", "YouTube processing failed: other"), "YouTube processing failed");

// --- X -----------------------------------------------------------------------
check("X credits are our side", humanizePostError("x", 'X tweet post failed: 402 {"title":"CreditsDepleted"}'), (s) => /our side/.test(s));
check("X's cap on our allowance is not a rate limit", humanizePostError("x", 'X tweet post failed: 429 {"title":"UsageCapExceeded","type":"https://api.x.com/2/problems/usage-capped"}'), (s) => /our side/.test(s));
check("an ordinary X 429 is a rate limit", humanizePostError("x", "X tweet post failed: 429 {}"), "X rate limit hit — try again later");
check("X duplicate", humanizePostError("x", 'X tweet post failed: 403 {"detail":"You are not allowed to create a Tweet with duplicate content."}'), (s) => /repeat/.test(s));
check("X video length", humanizePostError("x", 'X tweet post failed: 403 {"detail":"not allowed to post a video longer than 20 minutes"}'), (s) => /longer/.test(s));
check("another X 403 is unchanged", humanizePostError("x", "X tweet post failed: 403 {}"), "X permission denied");

check("Bluesky verified email", humanizePostError("bluesky", "Bluesky video upload failed: 401 unconfirmed_email"), (s) => /verif/.test(s) && !/reconnect/.test(s));

check("TikTok daily limit", humanizePostError("tiktok", "reached_active_user_cap"), (s) => s.includes("from ClipDash"));
check("legacy warnings keep the full instructions", humanizePostError("x", rules.MAYBE_POSTED_MESSAGE),
  "This post may have been published, but ClipDash couldn't save that. Check the platform before retrying, or it may post twice.");

// --- ClipDash's own messages are shown whole --------------------------------
for (const own of [
  "The upload stopped before it finished (it may have taken too long). Check the platform, then retry.",
  rules.PLAN_ENDED_MESSAGE, rules.ACCOUNT_REMOVED_MESSAGE, rules.accountRemovedWhileProcessing("x"), rules.stillProcessingMessage("pinterest"),
  rules.couldNotConfirmMessage("x"), rules.reconnectToConfirmMessage("tiktok"), rules.DAILY_LIMIT_MOVED_MESSAGE, rules.briefRetryMessage(1),
  RENDER_FAILED_MESSAGE, "Couldn't load this post's video. Retry the post.",
]) check(`whole: ${own.slice(0, 40)}`, humanizePostError("x", own), own);

// The worker's own error for a post whose upload row is gone carries an internal id; it must never be shown raw.
const UPLOAD_GONE = "Upload row not found for upload_id=00000000-0000-4000-8000-000000000041";
for (const provider of ["bluesky", "youtube", null]) {
  check(`a missing upload is explained, not shown raw (${provider})`, humanizePostError(provider, UPLOAD_GONE),
    (s) => !s.includes("upload_id") && !s.includes("00000000") && /video/i.test(s) && /upload it again/i.test(s));
}
