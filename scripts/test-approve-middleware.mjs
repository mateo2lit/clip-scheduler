// Run: node --test scripts/test-approve-middleware.mjs
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { loadTs, root } from "./harness.mjs";

function middleware(session = null) {
  return loadTs("src/middleware.ts", { env: { NEXT_PUBLIC_SUPABASE_URL: "https://supabase.test", NEXT_PUBLIC_SUPABASE_ANON_KEY: "anon" }, mocks: {
    "@supabase/ssr": { createServerClient: () => ({ auth: { getSession: async () => ({ data: { session } }) } }) },
    "next/server": { NextResponse: { next: () => ({ kind: "next", cookies: { set() {} } }), redirect: (url) => ({ kind: "redirect", to: String(url) }) } },
  } });
}
const req = (url) => ({ nextUrl: new URL(url), url, cookies: { getAll: () => [] } });

test("/approve needs a login and comes back to the same group", async () => {
  const out = await middleware().middleware(req("https://clipdash.test/approve/g1"));
  assert.equal(out.kind, "redirect");
  assert.equal(new URL(out.to).searchParams.get("redirect"), "/approve/g1");
});

test("/drop stays public", async () => {
  assert.equal((await middleware().middleware(req("https://clipdash.test/drop"))).kind, "next");
});

test("buildApproveRequest: TikTok rules per row, YouTube and Pinterest choices, nothing sent while a problem remains", () => {
  const f = loadTs("src/lib/approvalForm.ts");
  const view = { group_id: "g", content_version: "a".repeat(32), upload: { id: "u", preview_url: null, duration_seconds: 30, width: 1080, height: 1920 },
    rows: [
      { post_id: "p1", platform: "tiktok", account: { id: "t1", display_name: "TT" }, needs: ["tiktok"] },
      { post_id: "p2", platform: "youtube", account: { id: "y1", display_name: "YT" }, needs: ["privacy_status", "made_for_kids"] },
      { post_id: "p3", platform: "pinterest", account: { id: "pi", display_name: "PIN" }, needs: ["board_id"] },
    ], other_rows: [] };
  const info = { t1: { nickname: "tt", privacy_level_options: ["PUBLIC_TO_EVERYONE"], comment_disabled: true, duet_disabled: false, stitch_disabled: false, max_video_post_duration_sec: 600, can_post: true } };
  const tiktok = { privacyLevel: "PUBLIC_TO_EVERYONE", allowComments: true, allowDuet: false, allowStitch: false, commercialToggle: false, brandOrganic: false, brandContent: false, consentChecked: true, contentRightsChecked: true };
  const empty = JSON.parse(JSON.stringify(f.buildApproveRequest(view, {}, info, {})));
  assert.deepEqual(empty.problems.map((p) => p.post_id), ["p1", "p2", "p3"]);
  const full = JSON.parse(JSON.stringify(f.buildApproveRequest(view, { p1: { tiktok }, p2: { youtube: { privacy_status: "private", made_for_kids: false } }, p3: { pinterest: { board_id: "9" } } }, info, {})));
  assert.deepEqual(full.problems, []);
  assert.equal(full.body.choices.p1.tiktok.allow_comments, false, "comments are off where the account disables them");
  assert.deepEqual(full.body.choices.p3, { pinterest: { board_id: "9" } });
});

// ---- approvalForm: the rest of the page's pure logic ----

const plain = (x) => JSON.parse(JSON.stringify(x));
const form = () => loadTs("src/lib/approvalForm.ts");
const TT_INFO = { nickname: "tt.nick", privacy_level_options: ["PUBLIC_TO_EVERYONE", "SELF_ONLY"], comment_disabled: false, duet_disabled: false, stitch_disabled: false, max_video_post_duration_sec: 60, can_post: true };
const TT_DONE = { privacyLevel: "PUBLIC_TO_EVERYONE", allowComments: true, allowDuet: true, allowStitch: false, commercialToggle: false, brandOrganic: false, brandContent: false, consentChecked: true, contentRightsChecked: true };
const text = (caption, extra = {}) => ({ title: null, caption, truncated: false, will_fail: null, ...extra });
const row = (over) => ({
  post_id: "p1", platform: "instagram", account: { id: "a1", display_name: "Acct" }, upload_id: "u", title: null, caption: "hi",
  published_text: text("hi"), scheduled_for: "2026-12-11T15:30:00.000Z", posts_when_approved: "at_time", privacy_status: null, settings: {}, needs: [], ...over,
});
const viewOf = (rows, over = {}) => ({ group_id: "g", content_version: "b".repeat(32), upload: { id: "u", preview_url: null, duration_seconds: 30, width: null, height: null }, rows, created_by: { source: "api", key_name: "k" }, ...over });

test("a row that will fail blocks approval with the server's reason, before any choice", () => {
  const v = viewOf([row({ published_text: text("x", { will_fail: "Instagram needs a caption under 2200 characters." }) })]);
  const out = plain(form().buildApproveRequest(v, {}, {}, {}));
  assert.deepEqual(out.problems, [{ post_id: "p1", message: "Instagram needs a caption under 2200 characters." }]);
  assert.deepEqual(out.body, { content_version: "b".repeat(32), choices: {} });
});

test("rows with nothing to choose send no choices and have no problems", () => {
  const out = plain(form().buildApproveRequest(viewOf([row({}), row({ post_id: "p2", platform: "youtube", privacy_status: "public" })]), {}, {}, {}));
  assert.deepEqual(out, { body: { content_version: "b".repeat(32), choices: {} }, problems: [] });
});

test("TikTok: waits for creator info, shows its error, then the composer's rules in order", () => {
  const f = form();
  const tt = row({ platform: "tiktok", account: { id: "t1", display_name: "TT" }, needs: ["tiktok"] });
  const v = viewOf([tt]);
  assert.match(f.rowProblem(v, tt, { tiktok: TT_DONE }, {}, {}), /Loading this TikTok account/);
  assert.equal(f.rowProblem(v, tt, { tiktok: TT_DONE }, {}, { t1: "Reconnect TikTok" }), "Reconnect TikTok");
  assert.equal(f.rowProblem(v, tt, {}, { t1: TT_INFO }, {}), "Please select a privacy level for TikTok");
  assert.equal(f.rowProblem(v, tt, { tiktok: { ...TT_DONE, commercialToggle: true } }, { t1: TT_INFO }, {}), "You need to indicate if your content promotes yourself, a third party, or both.");
  assert.equal(f.rowProblem(v, tt, { tiktok: { ...TT_DONE, consentChecked: false } }, { t1: TT_INFO }, {}), "Agree to TikTok's Music Usage Confirmation to continue");
  assert.equal(f.rowProblem(v, tt, { tiktok: { ...TT_DONE, contentRightsChecked: false } }, { t1: TT_INFO }, {}), "Confirm your content rights to continue");
  assert.match(f.rowProblem(viewOf([tt], { upload: { id: "u", preview_url: null, duration_seconds: 90, width: null, height: null } }), tt, { tiktok: TT_DONE }, { t1: TT_INFO }, {}), /maximum duration of 60s/);
  assert.match(f.rowProblem(v, tt, { tiktok: TT_DONE }, { t1: { ...TT_INFO, can_post: false } }, {}), /doesn't let this account post right now/);
  assert.match(f.rowProblem(v, tt, { tiktok: { ...TT_DONE, privacyLevel: "FOLLOWER_OF_CREATOR" } }, { t1: TT_INFO }, {}), /can't post with that privacy level/);
  assert.equal(f.rowProblem(v, tt, { tiktok: TT_DONE }, { t1: TT_INFO }, {}), null);
});

test("TikTok: each row is checked against its own account's creator info", () => {
  const a = row({ post_id: "p1", platform: "tiktok", account: { id: "t1", display_name: "A" }, needs: ["tiktok"] });
  const b = row({ post_id: "p2", platform: "tiktok", account: { id: "t2", display_name: "B" }, needs: ["tiktok"] });
  const info = { t1: TT_INFO, t2: { ...TT_INFO, privacy_level_options: ["SELF_ONLY"], comment_disabled: true } };
  const out = plain(form().buildApproveRequest(viewOf([a, b]), { p1: { tiktok: TT_DONE }, p2: { tiktok: TT_DONE } }, info, {}));
  assert.deepEqual(out.problems.map((p) => p.post_id), ["p2"]);
  assert.deepEqual(Object.keys(out.body.choices), ["p1"]);
  const both = plain(form().buildApproveRequest(viewOf([a, b]), { p1: { tiktok: TT_DONE }, p2: { tiktok: { ...TT_DONE, privacyLevel: "SELF_ONLY" } } }, info, {}));
  assert.deepEqual(both.problems, []);
  assert.equal(both.body.choices.p1.tiktok.allow_comments, true);
  assert.equal(both.body.choices.p2.tiktok.allow_comments, false, "t2 disables comments");
});

test("TikTok choice has exactly the approve body's fields; brand flags only with the disclosure on", () => {
  const tt = row({ platform: "tiktok", account: { id: "t1", display_name: "TT" }, needs: ["tiktok"] });
  const on = plain(form().buildApproveRequest(viewOf([tt]), { p1: { tiktok: { ...TT_DONE, commercialToggle: true, brandOrganic: true } } }, { t1: TT_INFO }, {}));
  assert.deepEqual(on.body.choices.p1, { tiktok: { privacy_level: "PUBLIC_TO_EVERYONE", allow_comments: true, allow_duet: true, allow_stitch: false, commercial: true, brand_organic: true, brand_content: false, music_consent: true, rights_consent: true } });
  const off = plain(form().buildApproveRequest(viewOf([tt]), { p1: { tiktok: { ...TT_DONE, commercialToggle: false, brandOrganic: true } } }, { t1: TT_INFO }, {}));
  assert.equal(off.body.choices.p1.tiktok.brand_organic, false);
});

test("YouTube and Pinterest: only the open choices are required and sent", () => {
  const f = form();
  const yt = row({ post_id: "p2", platform: "youtube", needs: ["made_for_kids"], privacy_status: "unlisted" });
  const v = viewOf([yt]);
  assert.equal(f.rowProblem(v, yt, {}, {}, {}), "Say whether this video is made for kids");
  const sent = plain(f.buildApproveRequest(v, { p2: { youtube: { privacy_status: "public", made_for_kids: true } } }, {}, {}));
  assert.deepEqual(sent.body.choices.p2, { youtube: { made_for_kids: true } }, "privacy was decided when the post was prepared");
  const both = row({ post_id: "p2", platform: "youtube", needs: ["privacy_status", "made_for_kids"] });
  assert.equal(f.rowProblem(viewOf([both]), both, { youtube: { made_for_kids: false } }, {}, {}), "Choose who can watch this YouTube video");
  const pin = row({ post_id: "p3", platform: "pinterest", needs: ["board_id"] });
  assert.equal(f.rowProblem(viewOf([pin]), pin, { pinterest: { board_id: "" } }, {}, {}), "Choose a Pinterest board");
  const pinNoNeed = row({ post_id: "p3", platform: "pinterest", needs: [] });
  assert.deepEqual(plain(f.buildApproveRequest(viewOf([pinNoNeed]), { p3: { pinterest: { board_id: "5" } } }, {}, {})).body.choices, {});
});

test("withTikTokPatch starts from empty choices and applies the branded-content rule", () => {
  const f = form();
  const first = plain(f.withTikTokPatch({}, { allowDuet: true }));
  assert.deepEqual(first.tiktok, { ...plain(loadTs("src/lib/tiktokChoices.ts").EMPTY_TIKTOK_CHOICES), allowDuet: true });
  const priv = f.withTikTokPatch({ youtube: { made_for_kids: true } }, { privacyLevel: "SELF_ONLY" });
  const branded = plain(f.withTikTokPatch(priv, { commercialToggle: true, brandContent: true }));
  assert.equal(branded.tiktok.privacyLevel, "", "branded content can't stay private");
  assert.deepEqual(branded.youtube, { made_for_kids: true }, "the row's other choices are kept");
});

test("afterRefetch: same content_version keeps the choices; a new one clears them all and marks the changed rows", () => {
  const f = form();
  const tt = row({ post_id: "p1", platform: "tiktok", account: { id: "t1", display_name: "TT" }, needs: ["tiktok"] });
  const pin = row({ post_id: "p2", platform: "pinterest", needs: ["board_id"], settings: { b: 1, a: 2 } });
  const gone = row({ post_id: "p3" });
  const before = viewOf([tt, pin, gone]);
  const state = { p1: { tiktok: TT_DONE }, p2: { pinterest: { board_id: "7" } }, p3: {} };
  const fresh = viewOf([tt, pin, gone], { upload: { id: "u", preview_url: "https://signed.test/new", duration_seconds: 30, width: null, height: null } });
  const same = plain(f.afterRefetch(before, fresh, state));
  assert.deepEqual(same, { state, contentChanged: false, changed: [] }, "only the preview URL is new");
  const after = viewOf([{ ...tt, caption: "new", published_text: text("new") }, { ...pin, settings: { a: 2, b: 1 } }], { content_version: "c".repeat(32) });
  const out = plain(f.afterRefetch(before, after, state));
  assert.deepEqual(out, { state: {}, contentChanged: true, changed: ["p1"] }, "settings key order alone does not mark a row");
  assert.equal(f.afterRefetch(null, before, {}).contentChanged, true);
});

const upload = (over = {}) => ({ id: "u", preview_url: "https://signed.test/v1", preview_unavailable: null, duration_seconds: null, width: null, height: null, ...over });

test("no preview URL: approval is blocked and the wording says why", () => {
  const f = form();
  const no = (over) => f.previewProblem(viewOf([row({})], { upload: upload({ preview_url: null, ...over }) }));
  assert.equal(no({ preview_unavailable: "rendering" }), "This video is still being processed. Reload in a minute.");
  assert.equal(no({ preview_unavailable: "deleted" }), "This video is no longer available. Reject this post and create it again.");
  assert.equal(no({ preview_unavailable: "missing" }), "This post's video can't be previewed here.");
  assert.equal(no({ preview_unavailable: null }), "This post's video can't be previewed here.");
  assert.equal(f.previewProblem(viewOf([row({})], { upload: null })), "This post's video can't be previewed here.");
  assert.equal(f.previewProblem(viewOf([row({})], { upload: upload() })), null);
  assert.equal(f.previewProblem(viewOf([row({})], { upload: upload() }), f.PREVIEW_OK), null);
});

test("a video that fails to load is fetched again once; a second failure says the browser can't play it", () => {
  const f = form();
  const v1 = viewOf([row({})], { upload: upload() });
  const first = f.previewErrored(f.PREVIEW_OK, "https://signed.test/v1", "https://signed.test/v1");
  assert.equal(first.refetch, true);
  assert.match(f.previewProblem(v1, first.state), /didn't load/, "blocked while it is fetched again");
  // A late error from an old URL changes nothing.
  const stale = f.previewErrored(first.state, "https://signed.test/old", "https://signed.test/v1");
  assert.equal(stale.refetch, false);
  assert.equal(stale.state, first.state);
  // The fresh URL plays: back to normal, and a later expiry may fetch again.
  const v2 = viewOf([row({})], { upload: upload({ preview_url: "https://signed.test/v2" }) });
  const refetched = f.previewRefetched(first.state, "https://signed.test/v2");
  assert.equal(f.previewProblem(v2, refetched), null);
  // The fresh URL fails too: unplayable, no more fetching.
  const second = f.previewErrored(refetched, "https://signed.test/v2", "https://signed.test/v2");
  assert.equal(second.refetch, false);
  assert.equal(f.previewProblem(v2, second.state), "This browser can't play this video. Open this link on your phone or in another browser to approve.");
  assert.equal(f.previewErrored(second.state, "https://signed.test/v2", "https://signed.test/v2").refetch, false, "no loop");
  // The same URL came back after the re-fetch: it already failed, so it is unplayable here.
  assert.equal(f.previewProblem(v1, f.previewRefetched(first.state, "https://signed.test/v1")), f.PREVIEW_UNPLAYABLE);
  // Loading fine (loadedmetadata) resets: PREVIEW_OK has nothing failed.
  assert.deepEqual(plain(f.PREVIEW_OK), { failedUrl: null, retried: false, unplayable: false });
});

test("the view is fetched again before the signed URL expires, but not mid-playback or mid-reject", () => {
  const f = form();
  assert.equal(f.needsRefresh(0, 12 * 60_000), false);
  assert.equal(f.needsRefresh(0, 13 * 60_000), true);
  const ready = f.approvalReducer({ phase: "loading" }, { type: "loaded", view: viewOf([row({})]) });
  assert.equal(f.refreshTickAllowed(ready, false), true);
  assert.equal(f.refreshTickAllowed(ready, true), false, "the video is playing");
  assert.equal(f.refreshTickAllowed(f.approvalReducer(ready, { type: "reject_asked" }), false), false, "the reject confirmation is open");
  assert.equal(f.refreshTickAllowed(f.approvalReducer(ready, { type: "approve_started" }), false), false);
  assert.equal(f.refreshTickAllowed({ phase: "not_found" }, false), false);
});

test("a reject confirmation is ignored for 500 ms after it opens (no double-tap delete)", () => {
  const f = form();
  assert.equal(f.REJECT_CONFIRM_DELAY_MS, 500);
  assert.equal(f.confirmAccepted(1_000, 1_000), false);
  assert.equal(f.confirmAccepted(1_000, 1_499), false);
  assert.equal(f.confirmAccepted(1_000, 1_500), true);
  assert.equal(f.confirmAccepted(null, 9_999), false, "not open");
  assert.equal(f.REJECT_CONFIRM, "Delete these posts? The video isn't deleted now.");
});

test("Pinterest boards: a sign-in failure goes to login; the route's own error text is shown", () => {
  const f = form();
  assert.deepEqual(plain(f.boardsFailure(401, { ok: false, error: "Unauthorized" })), { kind: "signed_out" });
  assert.deepEqual(plain(f.boardsFailure(404, { ok: false, error: "Pinterest not connected" })), { kind: "message", message: "Pinterest not connected" });
  assert.match(f.boardsFailure(502, null).message, /Couldn't load this account's Pinterest boards/);
  assert.match(f.boardsFailure(0, null).message, /Couldn't reach Clip Dash/);
  assert.equal(f.boardsFailure(502, { ok: false, error: "x".repeat(1000) }).message.length <= 300, true, "a long upstream body is cut");
});

test("TikTok: the preview's own length counts when the server has none or a shorter one", () => {
  const f = form();
  const tt = row({ platform: "tiktok", account: { id: "t1", display_name: "TT" }, needs: ["tiktok"] });
  const noProbe = viewOf([tt], { upload: { id: "u", preview_url: "https://signed.test/v", duration_seconds: null, width: null, height: null } });
  assert.equal(f.rowProblem(noProbe, tt, { tiktok: TT_DONE }, { t1: TT_INFO }, {}), null);
  assert.match(f.rowProblem(noProbe, tt, { tiktok: TT_DONE }, { t1: TT_INFO }, {}, { videoDuration: 75.4 }), /maximum duration of 60s.*75s/);
  assert.equal(plain(f.buildApproveRequest(noProbe, { p1: { tiktok: TT_DONE } }, { t1: TT_INFO }, {}, { videoDuration: 75 })).problems.length, 1);
  assert.equal(f.videoDurationFor(viewOf([tt]), { videoDuration: 12 }), 30, "the longer of the two");
  assert.equal(f.videoDurationFor(noProbe, { videoDuration: NaN }), null);
});

test("failureOf reads the error envelope: not found, changed, signed out, server message", () => {
  const f = form();
  const env = (code, message, details) => ({ ok: false, error: { code, message, ...(details ? { details } : {}) } });
  assert.deepEqual(plain(f.failureOf(404, env("group_not_found", "x"))), { kind: "not_found" });
  assert.deepEqual(plain(f.failureOf(409, env("nothing_pending", "x"))), { kind: "not_found" });
  assert.deepEqual(plain(f.failureOf(409, env("content_changed", "x"))), { kind: "changed" });
  assert.deepEqual(plain(f.failureOf(401, { ok: false, error: "Unauthorized" })), { kind: "signed_out" });
  assert.deepEqual(plain(f.failureOf(409, env("cap_reached", "Too many posts on this account today."))), { kind: "message", message: "Too many posts on this account today." });
  assert.deepEqual(
    plain(f.failureOf(400, env("validation_failed", "The request is invalid: a: b. error.details.issues lists every problem.", { issues: [{ path: "choices.p1.tiktok", message: "TikTok (TT): pick again." }, { path: "p2", message: "this video already has a post on another X account" }] }))),
    { kind: "message", message: "TikTok (TT): pick again. This video already has a post on another X account" },
  );
  assert.deepEqual(plain(f.failureOf(500, { ok: false, error: "boom" })), { kind: "message", message: "boom" });
  assert.equal(f.failureOf(0, null).kind, "message");
  assert.match(f.failureOf(0, null).message, /Couldn't reach Clip Dash/);
  assert.match(f.failureOf(502, "<html>").message, /Something went wrong/);
});

test("approvalReducer: load, approve, a changed post, reject with confirmation, done states", () => {
  const f = form();
  const v = viewOf([row({})]);
  let s = f.approvalReducer({ phase: "loading" }, { type: "loaded", view: v });
  assert.equal(s.phase, "ready");
  assert.equal(s.notice, null);
  s = f.approvalReducer(s, { type: "approve_started" });
  assert.equal(s.busy, "approve");
  assert.equal(f.approvalReducer(s, { type: "approve_started" }), s, "no double submit");
  const failed = f.approvalReducer(s, { type: "action_failed", failure: { kind: "message", message: "Nope" } });
  assert.equal(failed.busy, null);
  assert.equal(failed.error, "Nope");
  const changed = f.approvalReducer(s, { type: "action_failed", failure: { kind: "changed" } });
  assert.equal(changed.busy, "reload");
  assert.equal(changed.notice, f.CHANGED_NOTICE);
  const reloaded = f.approvalReducer(changed, { type: "loaded", view: v, contentChanged: true, changed: ["p1"] });
  assert.equal(reloaded.notice, f.CHANGED_NOTICE, "the notice stays after the reload");
  assert.deepEqual([...reloaded.changed], ["p1"]);
  assert.equal(reloaded.busy, null);

  // A refresh for the preview URL: same content keeps the notice and marks; new content says so.
  const refreshing = f.approvalReducer(reloaded, { type: "refresh_started" });
  assert.equal(refreshing.busy, "reload");
  assert.equal(f.approvalReducer(refreshing, { type: "refresh_started" }), refreshing);
  const quiet = f.approvalReducer(refreshing, { type: "loaded", view: v });
  assert.equal(quiet.notice, f.CHANGED_NOTICE);
  assert.deepEqual([...quiet.changed], ["p1"]);
  const atApprove = f.approvalReducer(f.approvalReducer(f.approvalReducer({ phase: "loading" }, { type: "loaded", view: v }), { type: "refresh_started" }), { type: "loaded", view: v, notice: f.REFRESHED_NOTICE });
  assert.equal(atApprove.notice, f.REFRESHED_NOTICE);
  const changedOnRefresh = f.approvalReducer(refreshing, { type: "loaded", view: v, contentChanged: true, changed: [] });
  assert.equal(changedOnRefresh.notice, f.CHANGED_NOTICE);
  assert.equal(f.approvalReducer(s, { type: "action_failed", failure: { kind: "not_found" } }).phase, "not_found");
  assert.equal(f.approvalReducer(s, { type: "action_failed", failure: { kind: "signed_out" } }).phase, "signed_out");
  const done = f.approvalReducer(s, { type: "approve_succeeded", result: { group_id: "g", approved: ["p1"], scheduled_for: { p1: "2026-12-11T15:30:00.000Z" } } });
  assert.equal(done.phase, "approved");
  assert.equal(done.view, v);

  let r = f.approvalReducer({ phase: "loading" }, { type: "loaded", view: v });
  r = f.approvalReducer(r, { type: "reject_asked" });
  assert.equal(r.confirmingReject, true);
  assert.equal(f.approvalReducer(r, { type: "reject_cancelled" }).confirmingReject, false);
  r = f.approvalReducer(r, { type: "reject_started" });
  assert.equal(r.busy, "reject");
  assert.equal(r.confirmingReject, true, "the confirmation stays up (buttons disabled) while rejecting");
  assert.equal(f.approvalReducer(r, { type: "reject_cancelled" }), r, "can't cancel a reject in flight");
  const rejectFailed = f.approvalReducer(r, { type: "action_failed", failure: { kind: "message", message: "No" } });
  assert.equal(rejectFailed.busy, null);
  assert.equal(f.approvalReducer(r, { type: "reject_succeeded" }).phase, "rejected");
  const unasked = f.approvalReducer({ phase: "loading" }, { type: "loaded", view: v });
  assert.equal(f.approvalReducer(unasked, { type: "reject_started" }), unasked, "reject only after the confirmation opened");

  assert.equal(f.approvalReducer({ phase: "loading" }, { type: "load_failed", failure: { kind: "not_found" } }).phase, "not_found");
  const lf = f.approvalReducer({ phase: "loading" }, { type: "load_failed", failure: { kind: "message", message: "Down" } });
  assert.deepEqual(plain(lf), { phase: "failed", message: "Down" });
  assert.equal(f.approvalReducer({ phase: "loading" }, { type: "load_failed", failure: { kind: "changed" } }).phase, "failed");
});

test("times are shown in the viewer's zone with the zone named; 'now' rows say so", () => {
  const f = form();
  const ny = { timeZone: "America/New_York", locale: "en-US" };
  // ICU decides the exact punctuation and spacing; the test pins the parts and that only plain spaces are used.
  const looksLike = (s, day, time, zone) => {
    assert.equal(/[  ]/.test(s), false, `only plain spaces: ${JSON.stringify(s)}`);
    for (const part of [day, time, zone, "2026"]) assert.ok(s.includes(part), `${JSON.stringify(s)} has ${part}`);
  };
  looksLike(f.formatLocalTime("2026-12-11T15:30:00.000Z", ny), "Fri, Dec 11", "10:30 AM", "EST");
  looksLike(f.formatLocalTime("2026-12-11T15:30:00.000Z", { timeZone: "UTC", locale: "en-US" }), "Fri, Dec 11", "3:30 PM", "UTC");
  assert.equal(f.formatLocalTime("nope", ny), null);
  assert.equal(f.formatLocalTime(null, ny), null);
  assert.equal(f.whenText(row({ posts_when_approved: "now" }), ny), "As soon as you approve");
  assert.equal(f.whenText(row({}), ny), f.formatLocalTime("2026-12-11T15:30:00.000Z", ny));
  const now = Date.parse("2026-12-11T15:30:00.000Z");
  assert.equal(f.goesOutText("2026-12-11T15:30:00.000Z", now, ny), "Now, usually within a minute or two");
  looksLike(f.goesOutText("2026-12-12T15:30:00.000Z", now, ny), "Sat, Dec 12", "10:30 AM", "EST");
  assert.equal(f.goesOutText(undefined, now, ny), "Now, usually within a minute or two");
});

test("formatLocalTime turns ICU's no-break spaces into plain spaces", () => {
  const realFormat = Intl.DateTimeFormat;
  // Simulate an ICU that puts U+202F before AM and U+00A0 elsewhere.
  const fake = function (...args) {
    const inner = new realFormat(...args);
    return { format: (d) => inner.format(d).replace(" AM", " AM").replace(", 2026", ", 2026") };
  };
  // The harness sandbox shares this process's Intl object, so patching it here reaches the module.
  Intl.DateTimeFormat = fake;
  try {
    const s = form().formatLocalTime("2026-12-11T15:30:00.000Z", { timeZone: "America/New_York", locale: "en-US" });
    assert.equal(/[  ]/.test(s), false, JSON.stringify(s));
    assert.ok(s.includes("10:30 AM"));
  } finally {
    Intl.DateTimeFormat = realFormat;
  }
});

test("settingsList shows the stored settings in plain words, leaving out what is chosen on the page", () => {
  const f = form();
  assert.deepEqual(plain(f.settingsList(row({ platform: "youtube", privacy_status: "unlisted", needs: ["made_for_kids"],
    settings: { made_for_kids: true, is_short: true, tags: ["a", "b"], contains_synthetic_media: true, title_override: "T", localizations: [{ language: "de", title: "x" }] } }), { locale: "en" })), [
    { label: "Privacy", value: "Unlisted" },
    { label: "Short", value: "Yes" },
    { label: "Tags", value: "a, b" },
    { label: "Labelled as AI-generated", value: "Yes" },
    { label: "Localizations", value: "Language: German, Title: x" },
  ]);
  assert.deepEqual(plain(f.settingsList(row({ platform: "tiktok", needs: ["tiktok"], settings: { privacy_level: "SELF_ONLY", allow_comments: true, cover_timestamp_ms: 1500, aigc_disclosure: true } }))), [
    { label: "Cover frame", value: "1.5 s" },
  ], "TikTok's AI label is shown inside its controls");
  assert.deepEqual(plain(f.settingsList(row({ platform: "instagram", settings: { ig_type: "reel", share_to_feed: false, some_new_flag: "on", nested: { a: 1 } } }))), [
    { label: "Post type", value: "Reel" },
    { label: "Share to feed", value: "No" },
    { label: "Some new flag", value: "on" },
    { label: "Nested", value: "A: 1" },
  ]);
  assert.deepEqual(plain(f.settingsList(row({ platform: "pinterest", needs: ["board_id"], settings: { board_id: "9", link: "https://e.test" } }))), [{ label: "Link", value: "https://e.test" }]);
  assert.deepEqual(plain(f.settingsList(row({ platform: "youtube", ai_generated: true, settings: { contains_synthetic_media: true } }))), [], "the AI label has its own switch");
});

test("settingsList: no raw codes; objects and lists of objects are shown in full, never as a count", () => {
  const f = form();
  const list = (platform, settings) => plain(f.settingsList(row({ platform, settings }), { locale: "en" }));
  assert.deepEqual(list("youtube", { category: "howto", license: "creativeCommon", made_for_kids: false, recording_date: "2026-09-30", default_language: "es",
    localizations: [{ language: "es", title: "Hola", description: "Uno, dos" }, { language: "fr", title: "Salut" }] }), [
    { label: "Category", value: "How-to & Style" },
    { label: "License", value: "Creative Commons (Attribution)" },
    { label: "Made for kids", value: "No" },
    { label: "Recording date", value: "2026-09-30" },
    { label: "Language", value: "Spanish" },
    { label: "Localizations", value: "Language: Spanish, Title: Hola, Description: Uno, dos; Language: French, Title: Salut" },
  ]);
  assert.deepEqual(list("linkedin", { visibility: "LOGGED_IN", disable_reshare: true }), [
    { label: "Visibility", value: "Anyone signed in to LinkedIn" }, { label: "Resharing turned off", value: "Yes" }]);
  assert.deepEqual(list("bluesky", { reply_gate: "mentioned", adult_label: "porn", language: "pt-BR" }), [
    { label: "Who can reply", value: "People you mention" }, { label: "Adult content label", value: "Adult" }, { label: "Language", value: "Brazilian Portuguese" }]);
  assert.deepEqual(list("x", { reply_settings: "mentionedUsers" }), [{ label: "Who can reply", value: "Only accounts you mention" }]);
  assert.deepEqual(list("instagram", { ig_type: "post", collaborators: ["a", "b"] }), [{ label: "Post type", value: "Post" }, { label: "Collaborators", value: "a, b" }]);
  // A value with no words yet is shown as stored, never dropped or counted.
  assert.deepEqual(list("youtube", { category: "brand_new", extra: [[1, 2], { deep: { k: true } }] }), [
    { label: "Category", value: "brand_new" }, { label: "Extra", value: "1, 2; Deep: K: Yes" }]);
});

test("the category names on the approval page are the composer's, for every API category", () => {
  const src = fs.readFileSync(path.join(root, "src/app/uploads/page.tsx"), "utf8");
  const block = /const YOUTUBE_CATEGORIES: \{ value: YouTubeCategory; label: string \}\[\] = \[([\s\S]*?)\];/.exec(src)[1];
  const composer = Object.fromEntries([...block.matchAll(/value: "(\w+)", label: "([^"]+)"/g)].map((m) => [m[1], m[2]]));
  const names = plain(form().YOUTUBE_CATEGORY_NAMES);
  assert.deepEqual(names, composer);
  assert.deepEqual(Object.keys(names).sort(), [...loadTs("src/lib/apiV1/platformSettings.ts").YOUTUBE_CATEGORIES].sort());
});

test("the page's own words for a duplicate, a gone video and a video still processing", () => {
  const f = form();
  const env = (code) => ({ ok: false, error: { code, message: "API caller text: resend with allow_duplicate", details: {} } });
  assert.deepEqual(plain(f.failureOf(409, env("duplicate_post"))), { kind: "message", message: "This video is already scheduled for this account. Reject this post, or cancel the other one first." });
  assert.deepEqual(plain(f.failureOf(410, env("upload_deleted"))), { kind: "message", message: "This post's video is no longer available. Reject this post and create it again." });
  assert.deepEqual(plain(f.failureOf(409, env("upload_not_ready"))), { kind: "message", message: "This video is still being processed. Try again in a minute." });
});

test("a row whose cover can't be shown blocks Approve", () => {
  const f = form();
  const v = viewOf([row({ cover_unavailable: true })]);
  const out = plain(f.buildApproveRequest(v, {}, {}, {}));
  assert.deepEqual(out.problems.map((p) => p.message), ["This post's cover image can't be shown here."]);
});

test("the preview re-fetch after a video error waits until nothing is in flight and the reject confirmation is closed", () => {
  const f = form();
  const ready = f.approvalReducer({ phase: "loading" }, { type: "loaded", view: viewOf([row({})]) });
  assert.equal(f.previewRefetchNow(true, ready), true);
  assert.equal(f.previewRefetchNow(false, ready), false, "nothing pending");
  assert.equal(f.previewRefetchNow(true, f.approvalReducer(ready, { type: "approve_started" })), false, "approve in flight: wait");
  const confirming = f.approvalReducer(ready, { type: "reject_asked" });
  assert.equal(f.previewRefetchNow(true, confirming), false, "reject confirmation open: wait");
  assert.equal(f.previewRefetchNow(true, f.approvalReducer(confirming, { type: "reject_started" })), false);
  assert.equal(f.previewRefetchNow(true, f.approvalReducer(confirming, { type: "reject_cancelled" })), true, "runs once it is closed");
  assert.equal(f.previewRefetchNow(true, { phase: "approved", view: viewOf([row({})]), result: {} }), false);
});

// ---- Suggestions, own edits, some posts of a group ----

test("the API's values are suggestions: they count until the person changes them, and are always sent", () => {
  const f = form();
  const yt = row({ post_id: "p2", platform: "youtube", needs: ["privacy_status", "made_for_kids"], suggested: { privacy_status: "unlisted", made_for_kids: false } });
  const pin = row({ post_id: "p3", platform: "pinterest", needs: ["board_id"], suggested: { board: { id: "9", name: "Ideas" } } });
  const v = viewOf([yt, pin]);
  const send = (state) => plain(f.buildApproveRequest(v, state, {}, {}));
  assert.deepEqual(send({}).body.choices, { p2: { youtube: { privacy_status: "unlisted", made_for_kids: false } }, p3: { pinterest: { board_id: "9" } } });
  assert.deepEqual(send({ p2: { youtube: { privacy_status: "private", made_for_kids: true } }, p3: { pinterest: { board_id: "4" } } }).body.choices,
    { p2: { youtube: { privacy_status: "private", made_for_kids: true } }, p3: { pinterest: { board_id: "4" } } });
  // Going back to "Choose…" clears the suggestion too.
  assert.deepEqual(send({ p2: { youtube: { privacy_status: "" } }, p3: { pinterest: { board_id: "" } } }).problems.map((p) => p.message),
    ["Choose who can watch this YouTube video", "Choose a Pinterest board"]);
});

test("text on the screen that was not saved blocks approval; the same text does not", () => {
  const f = form();
  const one = row({ edit_text: { title: "T", caption: "hi" } });
  const problem = (draft) => f.rowProblem(viewOf([one]), one, { draft }, {}, {});
  assert.equal(problem({ title: "T", caption: "changed" }), f.UNSAVED_TEXT);
  assert.equal(problem({ title: "Other", caption: "hi" }), f.UNSAVED_TEXT);
  assert.equal(problem({ title: "T", caption: "hi" }), null);
  assert.equal(problem(undefined), null);
});

test("a saved edit replaces that post and the version; the rest of the page stands", () => {
  const f = form();
  const a = row({ edit_text: { title: null, caption: "hi" } }), b = row({ post_id: "p2" });
  const edit = { post_id: "p1", content_version: "c".repeat(32), title: "", caption: "new", published_text: text("new"), edit_text: { title: null, caption: "new" }, ai_generated: true, settings: { ai_generated: true } };
  const v = plain(f.withEdit(viewOf([a, b]), edit));
  assert.deepEqual([v.content_version, v.rows[0].published_text.caption, v.rows[0].ai_generated, v.rows[0].account], ["c".repeat(32), "new", true, a.account]);
  assert.deepEqual(v.rows[1], plain(b));
});

test("posts can be left out: they are not checked, not sent, and named in no problem; a post alone always counts", () => {
  const f = form();
  const tt = row({ post_id: "p1", platform: "tiktok", account: { id: "t1", display_name: "TT" }, needs: ["tiktok"] });
  const ig = row({ post_id: "p2" });
  const v = viewOf([tt, ig]);
  assert.deepEqual(plain(f.buildApproveRequest(v, {}, {}, {})).problems.map((p) => p.post_id), ["p1"]);
  const some = plain(f.buildApproveRequest(v, { p1: { skipped: true, draft: { title: null, caption: "typing" } } }, {}, {}));
  assert.deepEqual(some, { body: { content_version: v.content_version, choices: {}, post_ids: ["p2"] }, problems: [] });
  assert.equal(plain(f.buildApproveRequest(v, {}, {}, {})).body.post_ids, undefined, "all of them: the request is as before");
  assert.equal(f.includedRows(v, { p1: { skipped: true }, p2: { skipped: true } }).length, 0);
  assert.equal(f.includedRows(viewOf([ig]), { p2: { skipped: true } }).length, 1);
  const rest = plain(f.withoutRows(v, ["p2"], "d".repeat(32)));
  assert.deepEqual([rest.rows.map((x) => x.post_id), rest.content_version], [["p1"], "d".repeat(32)]);
  assert.equal(f.withoutRows(v, ["p1", "p2"], null), null);
});

test("a changed post clears the choices but not the text being typed, nor which posts are left out", () => {
  const f = form();
  const draft = { title: null, caption: "typing" };
  const before = viewOf([row({}), row({ post_id: "p2" })]);
  const after = viewOf([row({ caption: "x", published_text: text("x") }), row({ post_id: "p2" })], { content_version: "c".repeat(32) });
  assert.deepEqual(plain(f.afterRefetch(before, after, { p1: { draft, youtube: { made_for_kids: true } }, p2: { skipped: true, pinterest: { board_id: "1" } } })).state,
    { p1: { draft }, p2: { skipped: true } });
});

test("approvalReducer: a change to one post keeps the page; a refused one frees the buttons", () => {
  const f = form();
  const ready = f.approvalReducer({ phase: "loading" }, { type: "loaded", view: viewOf([row({}), row({ post_id: "p2" })]) });
  const saving = f.approvalReducer(ready, { type: "edit_started" });
  assert.equal(saving.busy, "edit");
  assert.equal(f.approvalReducer(saving, { type: "approve_started" }).busy, "edit", "nothing else starts meanwhile");
  assert.equal(f.approvalReducer(saving, { type: "edit_refused" }).busy, null);
  const next = f.approvalReducer(saving, { type: "view_updated", view: viewOf([row({ post_id: "p2" })]), notice: "Removed" });
  assert.deepEqual([next.phase, next.busy, next.view.rows.length, next.notice], ["ready", null, 1, "Removed"]);
});

test("a platform that is off says why and can be left out; the real account name is shown with the person's label", () => {
  const f = form();
  const off = row({ platform: "youtube", unavailable_reason: "YouTube is not open yet." });
  assert.match(f.rowProblem(viewOf([off]), off, {}, {}, {}), /^YouTube is not open yet\. Leave it out, or post this video from the Clip Dash website\.$/);
  assert.equal(f.accountText({ display_name: "Main", profile_name: "Jane's Channel" }), 'Jane\'s Channel, labelled "Main"');
  assert.equal(f.accountText({ display_name: "Jane", profile_name: "Jane" }), "Jane");
  assert.equal(f.accountText({ display_name: "Bluesky account", profile_name: null }), "Bluesky account");
  const fail = (code, message, details = {}) => plain(f.failureOf(409, { ok: false, error: { code, message, details } })).message;
  assert.equal(fail("caption_too_long", "This caption counts as 300 on X, and the limit is 280. Shorten it, or give this target its own shorter caption."), "This caption counts as 300 on X, and the limit is 280. Shorten it.");
  assert.equal(fail("platform_disabled", "… GET /api/v1/accounts …", { reason: "Off." }), "Off. Leave it out, or post this video from the Clip Dash website.");
});
