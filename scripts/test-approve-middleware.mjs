// Run: node --test scripts/test-approve-middleware.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { loadTs } from "./harness.mjs";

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
  assert.match(f.rowProblem(v, tt, { tiktok: TT_DONE }, { t1: { ...TT_INFO, can_post: false } }, {}), /not currently eligible/);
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

test("approval needs a watchable preview; the view is fetched again before the signed URL expires", () => {
  const f = form();
  assert.equal(f.previewProblem(viewOf([row({})])), f.PREVIEW_NOT_READY);
  assert.equal(f.previewProblem(viewOf([row({})], { upload: null })), "The video isn't ready to preview yet. Reload in a minute.");
  const watchable = viewOf([row({})], { upload: { id: "u", preview_url: "https://signed.test/v", duration_seconds: null, width: null, height: null } });
  assert.equal(f.previewProblem(watchable), null);
  assert.equal(f.previewProblem(watchable, true), f.PREVIEW_FAILED, "a video that failed to load blocks approval too");
  assert.equal(f.needsRefresh(0, 12 * 60_000), false);
  assert.equal(f.needsRefresh(0, 13 * 60_000), true);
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
  assert.deepEqual(plain(f.failureOf(429, env("cap_reached", "Too many posts on this account today."))), { kind: "message", message: "Too many posts on this account today." });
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
  assert.equal(f.approvalReducer(r, { type: "reject_succeeded" }).phase, "rejected");

  assert.equal(f.approvalReducer({ phase: "loading" }, { type: "load_failed", failure: { kind: "not_found" } }).phase, "not_found");
  const lf = f.approvalReducer({ phase: "loading" }, { type: "load_failed", failure: { kind: "message", message: "Down" } });
  assert.deepEqual(plain(lf), { phase: "failed", message: "Down" });
  assert.equal(f.approvalReducer({ phase: "loading" }, { type: "load_failed", failure: { kind: "changed" } }).phase, "failed");
});

test("times are shown in the viewer's zone with the zone named; 'now' rows say so", () => {
  const f = form();
  const ny = { timeZone: "America/New_York", locale: "en-US" };
  assert.equal(f.formatLocalTime("2026-12-11T15:30:00.000Z", ny), "Fri, Dec 11, 2026, 10:30 AM EST");
  assert.equal(f.formatLocalTime("2026-12-11T15:30:00.000Z", { timeZone: "UTC", locale: "en-US" }), "Fri, Dec 11, 2026, 3:30 PM UTC");
  assert.equal(f.formatLocalTime("nope", ny), null);
  assert.equal(f.formatLocalTime(null, ny), null);
  assert.equal(f.whenText(row({ posts_when_approved: "now" }), ny), "As soon as you approve");
  assert.equal(f.whenText(row({}), ny), "Fri, Dec 11, 2026, 10:30 AM EST");
  const now = Date.parse("2026-12-11T15:30:00.000Z");
  assert.equal(f.goesOutText("2026-12-11T15:30:00.000Z", now, ny), "Now, usually within a minute or two");
  assert.equal(f.goesOutText("2026-12-12T15:30:00.000Z", now, ny), "Sat, Dec 12, 2026, 10:30 AM EST");
  assert.equal(f.goesOutText(undefined, now, ny), "Now, usually within a minute or two");
});

test("settingsList shows the stored settings in plain words, leaving out what is chosen on the page", () => {
  const f = form();
  assert.deepEqual(plain(f.settingsList(row({ platform: "youtube", privacy_status: "unlisted", needs: ["made_for_kids"],
    settings: { made_for_kids: true, is_short: true, tags: ["a", "b"], contains_synthetic_media: true, title_override: "T", localizations: [{ language: "de", title: "x" }] } }))), [
    { label: "Privacy", value: "Unlisted" },
    { label: "Short", value: "Yes" },
    { label: "Tags", value: "a, b" },
    { label: "Labelled as AI-generated", value: "Yes" },
    { label: "Localizations", value: "1" },
  ]);
  assert.deepEqual(plain(f.settingsList(row({ platform: "tiktok", needs: ["tiktok"], settings: { privacy_level: "SELF_ONLY", allow_comments: true, cover_timestamp_ms: 1500, aigc_disclosure: true } }))), [
    { label: "Cover frame", value: "1.5 s" },
  ], "TikTok's AI label is shown inside its controls");
  assert.deepEqual(plain(f.settingsList(row({ platform: "instagram", settings: { ig_type: "reel", share_to_feed: false, some_new_flag: "on", nested: { a: 1 } } }))), [
    { label: "Post type", value: "reel" },
    { label: "Share to feed", value: "No" },
    { label: "Some new flag", value: "on" },
  ]);
  assert.deepEqual(plain(f.settingsList(row({ platform: "pinterest", needs: ["board_id"], settings: { board_id: "9", link: "https://e.test" } }))), [{ label: "Link", value: "https://e.test" }]);
  assert.deepEqual(plain(f.settingsList(row({ platform: "pinterest", settings: { board_id: "9" } }))), [{ label: "Board", value: "Board selected" }]);
  assert.deepEqual(plain(f.settingsList(row({ platform: "pinterest", board_name: "Recipes", settings: { board_id: "9" } }))), [{ label: "Board", value: "Recipes" }]);
});
