// Run: node --test scripts/test-tiktok-choices.mjs
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { loadTs, root } from "./harness.mjs";
// Imported natively too: the module must stay import-free, erasable TypeScript.
import * as native from "../src/lib/tiktokChoices.ts";

/** The composer and the audience picker it uses. */
const composer = () => ["src/app/uploads/page.tsx", "src/components/uploads/TikTokVisibility.tsx"].map((f) => fs.readFileSync(path.join(root, f), "utf8")).join("\n");
const t = () => loadTs("src/lib/tiktokChoices.ts");
const info = (over = {}) => ({ nickname: null, privacy_level_options: ["PUBLIC_TO_EVERYONE", "SELF_ONLY", "FOLLOWER_OF_CREATOR"], comment_disabled: false,
  duet_disabled: false, stitch_disabled: false, max_video_post_duration_sec: 600, can_post: true, ...over });
const name = (id) => ({ a: "Alpha", b: "Beta" })[id] ?? "Account";
const ok = { privacyLevel: "PUBLIC_TO_EVERYONE", allowComments: false, allowDuet: false, allowStitch: false, commercialToggle: false,
  brandOrganic: false, brandContent: false, consentChecked: true, contentRightsChecked: true };
const P = (x) => JSON.parse(JSON.stringify(x));

test("no defaults: empty privacy, every toggle off", () => {
  assert.deepEqual(P(t().EMPTY_TIKTOK_CHOICES), { privacyLevel: "", allowComments: false, allowDuet: false, allowStitch: false, commercialToggle: false, brandOrganic: false, brandContent: false, consentChecked: false, contentRightsChecked: false });
});

test("aggregate: privacy intersection, smallest positive max duration, all must be able to post, disabled lists", () => {
  const agg = P(t().aggregateCreatorInfo(["a", "b", "c"], { a: info({ nickname: "A1" }), b: info({ privacy_level_options: ["SELF_ONLY", "PUBLIC_TO_EVERYONE"], max_video_post_duration_sec: 60, comment_disabled: true, can_post: false }) }, name));
  assert.deepEqual(agg.ids, ["a", "b"]);
  assert.deepEqual(agg.privacyOptions, ["PUBLIC_TO_EVERYONE", "SELF_ONLY"]);
  assert.deepEqual([agg.maxDuration, agg.canPost, agg.anyCommentDisabled, agg.allCommentDisabled], [60, false, true, false]);
  assert.deepEqual([agg.nicknames, agg.commentDisabledAccounts, agg.cannotPostReasons], [["A1", "Beta"], ["Beta"], ["Beta: TikTok doesn't let this account post right now"]]);
  assert.equal(t().aggregateCreatorInfo(["z"], {}, name), null);
});

test("validation messages and their order", () => {
  const v = (a) => t().tiktokValidationError({ creatorError: null, aggregate: null, choices: ok, videoDuration: 30, ...a });
  const one = P(t().aggregateCreatorInfo(["a"], { a: info({ max_video_post_duration_sec: 10 }) }, name));
  assert.equal(v({ creatorError: "Alpha: boom" }), "Alpha: boom");
  assert.equal(v({ aggregate: { ...one, canPost: false, cannotPostReasons: ["TikTok's daily posting limit is reached"] } }), "TikTok's daily posting limit is reached");
  assert.equal(v({ aggregate: { ...one, privacyOptions: [], nicknames: ["Alpha"] } }), "Your selected TikTok accounts have no overlapping privacy options (Alpha). Uncheck one and post separately.");
  assert.equal(v({ choices: { ...ok, privacyLevel: "" } }), "Choose who can watch your TikTok video.");
  assert.equal(v({ choices: { ...ok, commercialToggle: true } }), "You need to indicate if your content promotes yourself, a third party, or both.");
  assert.equal(v({ aggregate: one }), "Video exceeds TikTok's maximum duration of 10s for your account (video is 30s).");
  assert.equal(v({ choices: { ...ok, consentChecked: false } }), "Agree to TikTok's Music Usage Confirmation to continue");
  assert.equal(v({ choices: { ...ok, contentRightsChecked: false } }), "Confirm your content rights to continue");
  assert.equal(v({}), null);
});

test("per-account settings honour account-level disables; branded content can't be private", () => {
  const s = P(t().tiktokSettingsForAccount({ ...ok, allowComments: true, allowDuet: true, brandOrganic: true }, info({ comment_disabled: true })));
  assert.deepEqual(s, { privacy_level: "PUBLIC_TO_EVERYONE", allow_comments: false, allow_duet: true, allow_stitch: false, brand_organic_toggle: true, brand_content_toggle: false });
  assert.equal(t().withBrandedContentRule({ ...ok, privacyLevel: "SELF_ONLY", brandContent: true }).privacyLevel, "");
});

test("the approval page's controls and the composer show the same required wording", () => {
  const comp = fs.readFileSync(path.join(root, "src/components/tiktok/TikTokPublishControls.tsx"), "utf8");
  const page = composer();
  for (const text of ["Music Usage Confirmation", "Branded Content Policy", "I confirm I am the creator or authorized rights holder", "Who can watch this on TikTok?", "Choose an option"]) {
    assert.ok(comp.includes(text), text);
    assert.ok(page.includes(text), `${text} in the composer`);
  }
});

test("the messages that block publishing are the composer's own", () => {
  const page = composer();
  const rules = fs.readFileSync(path.join(root, "src/lib/tiktokChoices.ts"), "utf8");
  const block = rules.slice(rules.indexOf("export function tiktokValidationError"), rules.indexOf("export function tiktokSettingsForAccount"));
  const fixed = [...block.matchAll(/return "([^"]+)"/g)].map((m) => m[1]);
  assert.ok(fixed.length >= 4);
  for (const message of fixed) assert.ok(page.includes(`"${message}"`), message);
});

// ---------------------------------------------------------------------------------------------
// Behaviour table: what the composer (src/app/uploads/page.tsx) does for the same choices. The
// composer has these rules inline; the approval page and the server use this module.
// ---------------------------------------------------------------------------------------------

const PUB = "PUBLIC_TO_EVERYONE", SELF = "SELF_ONLY", FOL = "FOLLOWER_OF_CREATOR", FRI = "MUTUAL_FOLLOW_FRIENDS";
const agg = (ids, map) => native.aggregateCreatorInfo(ids, map, name);
const val = (a) => native.tiktokValidationError({ creatorError: null, aggregate: null, choices: ok, videoDuration: 30, ...a });

test("table: the composer's initial TikTok state is the empty choice set (privacy unset, nothing on, nothing confirmed)", () => {
  // useState("") for privacy and useState(false) for the eight others; the upload reset sets them back to the same values.
  assert.deepEqual(native.EMPTY_TIKTOK_CHOICES, {
    privacyLevel: "", allowComments: false, allowDuet: false, allowStitch: false, commercialToggle: false,
    brandOrganic: false, brandContent: false, consentChecked: false, contentRightsChecked: false,
  });
  // Publishing is blocked from the start: the first unmet rule is the privacy choice.
  assert.equal(val({ choices: native.EMPTY_TIKTOK_CHOICES, aggregate: agg(["a"], { a: info() }) }), "Choose who can watch your TikTok video.");
  assert.equal(val({ choices: native.EMPTY_TIKTOK_CHOICES }), "Choose who can watch your TikTok video.");
});

test("table: aggregate of creator info", () => {
  const cases = [
    {
      what: "single account keeps its options in TikTok's order and uses its nickname",
      ids: ["a"], map: { a: info({ nickname: "nick", privacy_level_options: [FOL, PUB, SELF, FRI] }) },
      expect: { ids: ["a"], privacyOptions: [FOL, PUB, SELF, FRI], anyCommentDisabled: false, allCommentDisabled: false, anyDuetDisabled: false,
        allDuetDisabled: false, anyStitchDisabled: false, allStitchDisabled: false, maxDuration: 600, canPost: true, nicknames: ["nick"],
        commentDisabledAccounts: [], duetDisabledAccounts: [], stitchDisabledAccounts: [], cannotPostReasons: [] },
    },
    {
      what: "no nickname falls back to the account name; an unselected account is ignored",
      ids: ["b"], map: { a: info({ nickname: "other" }), b: info() },
      expect: { ids: ["b"], nicknames: ["Beta"] },
    },
    {
      what: "a private-only account offers only Private",
      ids: ["a"], map: { a: info({ privacy_level_options: [SELF] }) },
      expect: { privacyOptions: [SELF] },
    },
    {
      what: "two accounts: intersection in the first account's order; disabled flags any/all; names per flag",
      ids: ["a", "b"],
      map: {
        a: info({ nickname: "A1", privacy_level_options: [FOL, SELF, PUB], comment_disabled: true, duet_disabled: true, max_video_post_duration_sec: 0 }),
        b: info({ privacy_level_options: [PUB, FOL], comment_disabled: true, stitch_disabled: true, max_video_post_duration_sec: 180 }),
      },
      expect: { ids: ["a", "b"], privacyOptions: [FOL, PUB], anyCommentDisabled: true, allCommentDisabled: true, anyDuetDisabled: true,
        allDuetDisabled: false, anyStitchDisabled: true, allStitchDisabled: false, maxDuration: 180, canPost: true, nicknames: ["A1", "Beta"],
        commentDisabledAccounts: ["A1", "Beta"], duetDisabledAccounts: ["A1"], stitchDisabledAccounts: ["Beta"], cannotPostReasons: [] },
    },
    {
      what: "two accounts with no shared privacy option",
      ids: ["a", "b"], map: { a: info({ privacy_level_options: [SELF] }), b: info({ privacy_level_options: [PUB] }) },
      expect: { privacyOptions: [], nicknames: ["Alpha", "Beta"] },
    },
    {
      what: "no positive max duration means no limit (0)",
      ids: ["a", "b"], map: { a: info({ max_video_post_duration_sec: 0 }), b: info({ max_video_post_duration_sec: -1 }) },
      expect: { maxDuration: 0 },
    },
    {
      what: "every account must be able to post",
      ids: ["a", "b"], map: { a: info({ can_post: false }), b: info({ can_post: false }) },
      expect: { canPost: false, cannotPostReasons: ["Alpha: TikTok doesn't let this account post right now", "Beta: TikTok doesn't let this account post right now"] },
    },
  ];
  for (const c of cases) {
    const got = agg(c.ids, c.map);
    for (const [k, v] of Object.entries(c.expect)) assert.deepEqual(got[k], v, `${c.what}: ${k}`);
  }
  assert.equal(agg([], { a: info() }), null, "nothing selected");
  assert.equal(agg(["a", "b"], {}), null, "creator info not loaded yet");
});

test("table: creator-info errors become one banner line naming each account", () => {
  assert.equal(native.creatorErrorText([], { a: "x" }, name), null);
  assert.equal(native.creatorErrorText(["a", "b"], {}, name), null);
  assert.equal(native.creatorErrorText(["b", "a", "c"], { a: "token expired", b: "Failed to load TikTok creator info", z: "ignored" }, name),
    "Beta: Failed to load TikTok creator info • Alpha: token expired");
});

test("table: publish-blocking messages, in the composer's order", () => {
  const two = agg(["a", "b"], { a: info({ max_video_post_duration_sec: 60 }), b: info({ max_video_post_duration_sec: 90 }) });
  const oneAt60 = agg(["a"], { a: info({ max_video_post_duration_sec: 60 }) });
  const rows = [
    ["creator error wins over everything", { creatorError: "Alpha: boom", choices: native.EMPTY_TIKTOK_CHOICES }, "Alpha: boom"],
    ["some accounts cannot post", { aggregate: agg(["a", "b"], { a: info(), b: info({ can_post: false }) }) },
      "Beta: TikTok doesn't let this account post right now"],
    ["no account can post", { aggregate: agg(["a", "b"], { a: info({ can_post: false }), b: info({ can_post: false, reason: "Daily limit reached" }) }) },
      "Alpha: TikTok doesn't let this account post right now • Beta: Daily limit reached"],
    ["cannot-post comes before no-overlap", { aggregate: agg(["a", "b"], { a: info({ can_post: false, privacy_level_options: [SELF] }), b: info({ privacy_level_options: [PUB] }) }) },
      "Alpha: TikTok doesn't let this account post right now"],
    ["no overlapping privacy options", { aggregate: agg(["a", "b"], { a: info({ privacy_level_options: [SELF] }), b: info({ privacy_level_options: [PUB] }) }) },
      "Your selected TikTok accounts have no overlapping privacy options (Alpha, Beta). Uncheck one and post separately."],
    ["no default privacy: nothing chosen blocks before anything else the user does", { choices: { ...native.EMPTY_TIKTOK_CHOICES, commercialToggle: true } },
      "Choose who can watch your TikTok video."],
    ["commercial toggle on with no option", { choices: { ...ok, commercialToggle: true }, videoDuration: 9999, aggregate: oneAt60 },
      "You need to indicate if your content promotes yourself, a third party, or both."],
    ["commercial toggle on with Your Brand", { choices: { ...ok, commercialToggle: true, brandOrganic: true } }, null],
    ["commercial toggle on with Branded Content", { choices: { ...ok, commercialToggle: true, brandContent: true } }, null],
    ["video longer than one account's max", { aggregate: oneAt60, videoDuration: 61 },
      "Video exceeds TikTok's maximum duration of 60s for your account (video is 61s)."],
    ["video longer than the smallest max across accounts (rounded)", { aggregate: two, videoDuration: 60.4 },
      "Video exceeds TikTok's maximum duration of 60s across your selected TikTok accounts (video is 60s)."],
    ["video exactly at the max is allowed", { aggregate: oneAt60, videoDuration: 60 }, null],
    ["unknown video duration skips the check", { aggregate: oneAt60, videoDuration: null }, null],
    ["no max duration (0) skips the check", { aggregate: agg(["a"], { a: info({ max_video_post_duration_sec: 0 }) }), videoDuration: 99999 }, null],
    ["duration comes before the confirmations", { aggregate: oneAt60, videoDuration: 61, choices: { ...ok, consentChecked: false } },
      "Video exceeds TikTok's maximum duration of 60s for your account (video is 61s)."],
    ["music confirmation comes before content rights", { choices: { ...ok, consentChecked: false, contentRightsChecked: false } },
      "Agree to TikTok's Music Usage Confirmation to continue"],
    ["content rights", { choices: { ...ok, contentRightsChecked: false } }, "Confirm your content rights to continue"],
    ["creator info still loading does not block by itself", { aggregate: null }, null],
    ["toggles left off is fine", { aggregate: agg(["a"], { a: info({ comment_disabled: true, duet_disabled: true, stitch_disabled: true }) }) }, null],
  ];
  for (const [what, input, expected] of rows) assert.equal(val(input), expected, what);
});

test("table: branded content can't be private (the composer's effect, as a pure function)", () => {
  const branded = { ...ok, privacyLevel: SELF, brandContent: true };
  assert.deepEqual(native.withBrandedContentRule(branded), { ...branded, privacyLevel: "" });
  for (const c of [{ ...ok, privacyLevel: PUB, brandContent: true }, { ...ok, privacyLevel: SELF }, { ...ok, privacyLevel: SELF, brandOrganic: true, commercialToggle: true }]) {
    assert.equal(native.withBrandedContentRule(c), c, "unchanged choices come back as the same object (no extra render)");
  }
  // A private-only account with Branded Content on can't be posted: privacy is cleared and stays required.
  const privateOnly = agg(["a"], { a: info({ privacy_level_options: [SELF] }) });
  const cleared = native.withBrandedContentRule({ ...ok, commercialToggle: true, brandContent: true, privacyLevel: SELF });
  assert.equal(val({ aggregate: privateOnly, choices: cleared }), "Choose who can watch your TikTok video.");
});

test("table: tiktok_settings and privacy_status sent to /api/scheduled-posts/create per account", () => {
  const all = { ...ok, privacyLevel: FOL, allowComments: true, allowDuet: true, allowStitch: true };
  const rows = [
    ["nothing chosen, no creator info", native.EMPTY_TIKTOK_CHOICES, null,
      { privacy_level: "", allow_comments: false, allow_duet: false, allow_stitch: false, brand_organic_toggle: false, brand_content_toggle: false }],
    ["all on, no creator info for the row (no account id): the user's choices pass through", all, null,
      { privacy_level: FOL, allow_comments: true, allow_duet: true, allow_stitch: true, brand_organic_toggle: false, brand_content_toggle: false }],
    ["all on, account allows everything", all, info(),
      { privacy_level: FOL, allow_comments: true, allow_duet: true, allow_stitch: true, brand_organic_toggle: false, brand_content_toggle: false }],
    ["all on, account disables duet and stitch: forced off for this account only", all, info({ duet_disabled: true, stitch_disabled: true }),
      { privacy_level: FOL, allow_comments: true, allow_duet: false, allow_stitch: false, brand_organic_toggle: false, brand_content_toggle: false }],
    ["all off, account disables nothing: stays off", { ...ok, privacyLevel: PUB }, info(),
      { privacy_level: PUB, allow_comments: false, allow_duet: false, allow_stitch: false, brand_organic_toggle: false, brand_content_toggle: false }],
    ["disclosure flags are sent as chosen", { ...ok, commercialToggle: true, brandOrganic: true, brandContent: true }, info({ comment_disabled: true }),
      { privacy_level: PUB, allow_comments: false, allow_duet: false, allow_stitch: false, brand_organic_toggle: true, brand_content_toggle: true }],
  ];
  for (const [what, choices, acctInfo, expected] of rows) {
    const s = native.tiktokSettingsForAccount(choices, acctInfo);
    assert.deepEqual(s, expected, what);
    // The composer sends body.privacy_status = ttPrivacyLevel for TikTok rows: the same value as privacy_level.
    assert.equal(s.privacy_level, choices.privacyLevel, `${what}: privacy_status`);
  }
  // Two accounts with different creator settings, one shared set of choices.
  const a = native.tiktokSettingsForAccount(all, info({ comment_disabled: true }));
  const b = native.tiktokSettingsForAccount(all, info({ duet_disabled: true }));
  assert.deepEqual([a.allow_comments, a.allow_duet, b.allow_comments, b.allow_duet], [false, true, true, false]);
});

test("Your Brand is labelled \"Paid partnership\" when Branded Content is ticked too, on the approval page and in the composer", () => {
  assert.equal(native.yourBrandLabel(false), "Promotional content");
  assert.equal(native.yourBrandLabel(true), "Paid partnership");
  for (const [file, arg] of [["src/components/tiktok/TikTokPublishControls.tsx", "choices.brandContent"], ["src/app/uploads/page.tsx", "ttBrandContent"]]) {
    const source = fs.readFileSync(path.join(root, file), "utf8");
    assert.ok(source.includes(`labeled as &quot;{yourBrandLabel(${arg})}&quot;`), file);
    assert.ok(!source.includes("&quot;Promotional content&quot;"), file);
  }
});
