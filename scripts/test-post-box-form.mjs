// Run: node --test scripts/test-post-box-form.mjs
// The chat box without its screen: what the assistant's arguments become, what is still missing, what is sent.
import test from "node:test";
import assert from "node:assert/strict";
import { loadTs } from "./harness.mjs";
import { id } from "./apiFixtures.mjs";

const NOW = Date.parse("2026-12-27T18:00:00Z");
const ZONE = "America/Chicago";
const load = (file) => loadTs(`src/lib/postBox/${file}.ts`, { now: NOW });
const { normalizeDraft, draftTime, OpenPostBoxInput, EMPTY_DRAFT } = load("draft");
const f = load("form");
const { PLATFORM_OPTIONS, NOT_IN_BOX } = load("options");
const zone = load("zone");
const { PLATFORM_SETTINGS, YOUTUBE_TRANSLATION_KEYS, checkTargetSettings } = loadTs("src/lib/apiV1/platformSettings.ts");
const { VALUE_WORDS } = loadTs("src/lib/approvalForm.ts");
const plain = (x) => JSON.parse(JSON.stringify(x));

const acct = (n, platform, over = {}) => ({ id: id(n), platform, display_name: `${platform} ${n}`, needs_reconnect: false, ...over });
const ACCOUNTS = [acct(1, "instagram"), acct(2, "x"), acct(3, "x"), acct(4, "youtube"), acct(5, "tiktok"), acct(6, "pinterest"), acct(7, "linkedin"), acct(8, "bluesky"), acct(9, "facebook")];
const VIDEO = { duration_seconds: 8, width: 1080, height: 1920 };
const ctx = (over = {}) => ({ accounts: ACCOUNTS, video: VIDEO, videoProblem: null, timeZone: ZONE, boardsInBox: false, ...over });
const start = (args = {}, accounts = ACCOUNTS, off = []) => f.initialForm(normalizeDraft(OpenPostBoxInput.parse(args)).draft, accounts, off, ZONE, NOW);
const form = (args = {}, over = {}) => ({ ...start({ upload_id: id(41), ...args }).form, ...over });
const messages = (fm, c = ctx()) => plain(f.boxProblems(fm, c, NOW)).map((p) => p.message);

test("every option in the box is one the API takes, with the API's own values, and none is missing without a reason", () => {
  for (const [platform, schema] of Object.entries(PLATFORM_SETTINGS)) {
    const shown = PLATFORM_OPTIONS[platform].map((o) => o.key);
    const skipped = Object.keys(NOT_IN_BOX[platform] ?? {});
    const accepted = Object.keys(schema.shape).filter((k) => !YOUTUBE_TRANSLATION_KEYS.includes(k));
    assert.deepEqual([...shown, ...skipped].sort(), accepted.sort(), platform);
    for (const o of PLATFORM_OPTIONS[platform]) {
      const values = o.kind === "choice" || o.kind === "select" ? o.options.map((c) => (c.value === "true" ? true : c.value === "false" ? false : c.value))
        : o.kind === "toggle" || o.kind === "yesno" ? [true, false] : o.kind === "seconds" ? [0, 1500] : [];
      for (const v of values) assert.ok(checkTargetSettings(platform, { [o.key]: v }).ok, `${platform}.${o.key} = ${v}`);
      if ((o.kind === "choice" || o.kind === "select") && VALUE_WORDS[o.key]) for (const c of o.options) assert.equal(c.label, VALUE_WORDS[o.key][c.value], `${platform}.${o.key}`);
    }
  }
});

test("the assistant's arguments: times in every form, and unusable parts left out with a reason", () => {
  assert.deepEqual(plain(draftTime("now")), { type: "now" });
  assert.deepEqual(plain(draftTime("2026-12-28T17:00:00-06:00")), { type: "at", at: "2026-12-28T23:00:00.000Z" });
  for (const local of ["2026-12-28T17:00", "2026-12-28 17:00", "2026-12-28T17:00:00"]) assert.deepEqual(plain(draftTime(local)), { type: "local", local: "2026-12-28T17:00" });
  for (const bad of ["tomorrow at 5", "2026-02-30T10:00", "2026-13-01T10:00", "<b>", ""]) assert.equal(draftTime(bad), null, bad);

  const { draft, ignored } = normalizeDraft({ platforms: ["x"], time: "tomorrow at 5", settings: {
    youtube: { privacy_status: "public", made_for_kids: false, playlist_id: "PL1", tags: ["a", "b c"], '<img src=x onerror="x">': 1 },
    pinterest: { board_id: "12", link: "javascript:alert(1)" }, tiktok: { privacy_level: "SELF_ONLY" }, instagram: { ig_type: "story" } } });
  assert.deepEqual(plain(draft.settings), { youtube: { tags: "a, b c" }, instagram: { ig_type: "story" } });
  assert.deepEqual(plain(draft.platforms), ["x", "youtube", "pinterest", "tiktok", "instagram"], "options for a platform mean that platform");
  assert.equal(draft.time, null);
  const why = ignored.join("\n");
  for (const re of [/privacy_status is chosen by the person/, /made_for_kids is chosen/, /playlist_id is chosen/, /board_id is chosen/, /TikTok's options are chosen by the person/, /Pinterest link was not accepted/, /time was not understood/]) assert.match(why, re);
  assert.doesNotMatch(why, /[<>]img|onerror=/, "an unknown key is not repeated as sent");
  assert.throws(() => OpenPostBoxInput.parse({ caption: "x".repeat(10_001) }));
  assert.throws(() => OpenPostBoxInput.parse({ platforms: ["myspace"] }));
});

test("the first form: one account per named platform, never a guess between several, and a reason for the rest", () => {
  const { form: a, notes } = start({ platforms: ["instagram", "x", "linkedin"], caption: "Hi", time: "2026-12-28T17:00" }, ACCOUNTS.filter((x) => x.platform !== "linkedin"));
  assert.deepEqual(plain(a.accountIds), [id(1)]);
  assert.deepEqual(plain(notes), ["You have 2 X accounts. Pick where this goes.", "No LinkedIn account is connected. You can connect one on Clip Dash."]);
  assert.deepEqual([a.when, a.local, a.caption], ["at", "2026-12-28T17:00", "Hi"]);
  // A platform that is off has its own reason in the box; it is not "not connected".
  assert.deepEqual(plain(start({ platforms: ["youtube"] }, [], [{ platform: "youtube", reason: "Not open yet" }]).notes), []);
  assert.deepEqual(plain(start({ account_ids: [id(2), id(77)] }).form.accountIds), [id(2)]);
  assert.match(start({ account_ids: [id(77)] }).notes[0], /isn't available here/);
  // An instant is shown on the person's own clock; without a time the next full hour is ready, unused.
  assert.equal(start({ time: "2026-12-28T23:00:00Z" }).form.local, "2026-12-28T17:00");
  assert.deepEqual([start().form.when, start().form.local], ["now", "2026-12-27T13:00"]);
  assert.equal(start({ time: "now" }).form.when, "now");
});

test("X takes one account: another one takes its place", () => {
  assert.deepEqual(plain(f.withAccount([id(1), id(2)], ACCOUNTS[2], ACCOUNTS)), [id(1), id(3)]);
  assert.deepEqual(plain(f.withAccount([id(1)], ACCOUNTS[7], ACCOUNTS)), [id(1), id(8)]);
});

test("what is missing: video, accounts, a past or far time, YouTube's title and its two choices, a board", () => {
  assert.deepEqual(messages(start().form), ["Choose a video", "Choose where to post"]);
  assert.deepEqual(messages(form({ platforms: ["instagram"], time: "2026-12-20T10:00" })), ["That time has already passed. Pick a time in the future."]);
  assert.match(messages(form({ platforms: ["instagram"], time: "2028-12-20T10:00" }))[0], /within a year/);
  // Whatever the assistant sent, these two start empty.
  const yt = form({ platforms: ["youtube"], settings: { youtube: { privacy_status: "public", made_for_kids: false } } });
  assert.deepEqual(messages(yt), ["YouTube needs a title", "Choose who can watch this YouTube video", "Say whether this video is made for kids"]);
  const ready = { ...yt, title: "T", settings: { youtube: { privacy_status: "private", made_for_kids: false } } };
  assert.deepEqual(messages(ready), []);
  assert.match(messages({ ...ready, title: "a <b> c" })[0], /does not accept "<" or ">"/);
  const pin = form({ platforms: ["pinterest"] });
  assert.deepEqual(messages(pin), [], "without boards here the approval page asks");
  assert.deepEqual(messages(pin, ctx({ boardsInBox: true })), ["Choose a Pinterest board"]);
  assert.deepEqual(messages({ ...pin, boards: { [id(6)]: "12" } }, ctx({ boardsInBox: true })), []);
  assert.match(messages({ ...pin, settings: { pinterest: { link: "example.com" } } })[0], /start.* with https|starting with https/);
  assert.match(messages({ ...form({ platforms: ["instagram"] }), settings: { instagram: { cover_offset_ms: 9000 } } })[0], /after the end of the video/);
  assert.equal(messages(form({ platforms: ["linkedin"] })).length, 1, "LinkedIn needs some text");
});

test("text: counted and refused exactly as the API does, with the shared text, a platform's own, and a Story's none", () => {
  const long = "a".repeat(281);
  const both = form({ platforms: ["instagram"], account_ids: [id(2)], caption: long });
  const [problem] = plain(f.boxProblems(both, ctx(), NOW));
  assert.deepEqual([problem.platform, problem.field], ["x", "caption"]);
  assert.match(problem.message, /counts as 281 on X.*Shorten it, or write a shorter one for this platform only\.$/);
  assert.deepEqual(plain(f.textCount(both, "x", "caption")), { length: 281, max: 280, label: "characters" });
  assert.deepEqual(messages({ ...both, ownText: { x: { title: "", caption: "short" } } }), []);
  // The title goes in front of the caption where a platform has none of its own.
  assert.equal(f.textCount(form({ caption: "abc", title: "Hey" }), "x", "caption").length, 8);
  assert.equal(f.textCount(form({ caption: "👩‍👩‍👧 hi" }), "bluesky", "caption").length, 4);
  const story = form({ platforms: ["instagram"], caption: "a".repeat(3000), settings: { instagram: { ig_type: "story" } } });
  assert.deepEqual([messages(story).length, f.textCount(story, "instagram", "caption")], [0, null]);
});

test("the request: only what applies, blanks and defaults left out, YouTube's Short decided by the video", () => {
  let fm = form({ platforms: ["instagram", "youtube", "tiktok", "pinterest"], account_ids: [id(3)], caption: "Hi", title: "T", time: "2026-12-28T17:00", ai_generated: true, platform_captions: { x: "For X" } });
  fm = { ...fm, settings: { instagram: { ig_type: "story", first_comment: "kept but not sent", user_tags: " @a " }, youtube: { privacy_status: "unlisted", made_for_kids: true, tags: "  " } }, boards: { [id(6)]: "12" } };
  assert.deepEqual(plain(f.buildPost(fm, ctx())), {
    upload_id: id(41), caption: "Hi", title: "T", ai_generated: true, schedule: { type: "at", at: "2026-12-28T23:00:00.000Z" },
    targets: [
      { account_id: id(1), settings: { ig_type: "story", user_tags: "@a" } }, { account_id: id(3), caption: "For X" },
      { account_id: id(4), settings: { privacy_status: "unlisted", made_for_kids: true, is_short: true } }, { account_id: id(5) }, { account_id: id(6), settings: { board_id: "12" } },
    ],
  });
  assert.equal(f.settingsFor(fm, "youtube", { duration_seconds: 200, width: 1080, height: 1920 }).is_short, false);
  const toggle = PLATFORM_OPTIONS.youtube.find((o) => o.key === "notify_subscribers");
  const off = f.withSetting(fm, "youtube", toggle, false);
  assert.equal(off.settings.youtube.notify_subscribers, false);
  assert.ok(!("notify_subscribers" in f.withSetting(off, "youtube", toggle, true).settings.youtube), "back at the default is not sent");
  assert.equal(f.changedCount({ ...fm, settings: { x: { paid_partnership: true } } }, "x"), 1);
});

test("the server's refusals in the box's words, next to their account", () => {
  const sent = { targets: [{ account_id: id(1) }, { account_id: id(3) }] };
  const say = (issues) => plain(f.serverProblems(issues, sent, ACCOUNTS));
  const [dup] = say([{ code: "duplicate_post", message: `This video already has a post for account ${id(1)} … "allow_duplicate": true`, path: "targets.0.account_id" }]);
  assert.deepEqual([dup.platform, dup.accountId, dup.message], ["instagram", id(1), "This video already has a post on this account."]);
  assert.ok(f.isDuplicate([{ code: "duplicate_post", message: "" }]));
  assert.match(say([{ code: "x_duplicate_across_accounts", message: "…", path: "targets.1.account_id" }])[0].message, /Leave X out/);
  const cap = say([{ code: "cap_reached", message: `Instagram account ${id(1)} already has 50 posts within 24 hours of …`, path: "targets.0.account_id" }])[0].message;
  assert.doesNotMatch(cap, /0000/);
  assert.match(say([{ code: "platform_disabled", message: "YouTube is not open yet. Pick an account on another platform from GET /api/v1/accounts, or post this one from the Clip Dash website.", path: "targets.0.account_id" }])[0].message, /^YouTube is not open yet\. Leave it out/);
  assert.equal(say([{ code: "upload_deleted", message: "a", path: "upload_id" }, { code: "upload_deleted", message: "b", path: "upload_id" }]).length, 1, "said once");
});

test("clock times around the hour that is skipped and the hour that comes twice", () => {
  assert.equal(new Date(zone.instantOf("2026-07-01T09:00", ZONE)).toISOString(), "2026-07-01T14:00:00.000Z");
  // 2026-03-08 02:30 does not exist in Chicago: an hour later, never an hour earlier.
  assert.equal(zone.wallTime(zone.instantOf("2026-03-08T02:30", ZONE), ZONE), "2026-03-08T03:30");
  assert.equal(zone.wallTime(zone.instantOf("2026-11-01T01:30", ZONE), ZONE), "2026-11-01T01:30");
  assert.equal(new Date(zone.instantOf("2026-12-28T17:00", "Asia/Kolkata")).toISOString(), "2026-12-28T11:30:00.000Z");
  assert.equal(zone.instantOf("soon", ZONE), null);
  assert.equal(zone.knownZone("Not/AZone", "Europe/Madrid"), "Europe/Madrid");
  assert.match(zone.zoneName(ZONE, "en-US"), /^Central Time \(America\/Chicago\)$/);
});

test("the empty draft makes an empty form", () => {
  assert.deepEqual(plain(f.initialForm(EMPTY_DRAFT, ACCOUNTS, [], ZONE, NOW).form.accountIds), []);
});
