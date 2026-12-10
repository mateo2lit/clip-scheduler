// Run: node --test scripts/test-tiktok-choices.mjs
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { loadTs, root } from "./harness.mjs";
// Imported natively too: the module must stay import-free, erasable TypeScript.
import * as native from "../src/lib/tiktokChoices.ts";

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
  assert.deepEqual([agg.nicknames, agg.commentDisabledAccounts, agg.cannotPostAccounts], [["A1", "Beta"], ["Beta"], ["Beta"]]);
  assert.equal(t().aggregateCreatorInfo(["z"], {}, name), null);
});

test("validation messages and their order are unchanged", () => {
  const v = (a) => t().tiktokValidationError({ creatorError: null, aggregate: null, choices: ok, videoDuration: 30, ...a });
  const one = P(t().aggregateCreatorInfo(["a"], { a: info({ max_video_post_duration_sec: 10 }) }, name));
  assert.equal(v({ creatorError: "Alpha: boom" }), "Alpha: boom");
  assert.equal(v({ aggregate: { ...one, canPost: false, cannotPostAccounts: ["Alpha"] } }), "Your TikTok account is not currently eligible to post. Please try again later.");
  assert.equal(v({ aggregate: { ...one, privacyOptions: [], nicknames: ["Alpha"] } }), "Your selected TikTok accounts have no overlapping privacy options (Alpha). Uncheck one and post separately.");
  assert.equal(v({ choices: { ...ok, privacyLevel: "" } }), "Please select a privacy level for TikTok");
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

test("the required wording moved to the shared component and is not duplicated in the composer", () => {
  const comp = fs.readFileSync(path.join(root, "src/components/tiktok/TikTokPublishControls.tsx"), "utf8");
  const page = fs.readFileSync(path.join(root, "src/app/uploads/page.tsx"), "utf8");
  for (const s of ["Music Usage Confirmation", "Branded Content Policy", "I confirm I am the creator or authorized rights holder", "Who can watch this video", "Select who can watch..."]) {
    assert.ok(comp.includes(s), s);
    assert.ok(!page.includes(s), `${s} still in the composer`);
  }
  assert.match(page, /<TikTokPublishControls\b/);
  assert.match(page, /useTikTokCreatorInfo\(/);
  for (const key of ["privacy_level", "allow_comments", "allow_duet", "allow_stitch", "brand_organic_toggle", "brand_content_toggle"]) {
    assert.match(fs.readFileSync(path.join(root, "src/lib/tiktokChoices.ts"), "utf8"), new RegExp(key));
  }
  assert.match(page, /tiktokSettingsForAccount\(ttChoices, acctInfo\)/);
  assert.match(page, /aigc_disclosure: aiGenerated/);
});

test("the composer runs its TikTok rules through the shared module (the table below is what it does)", () => {
  const page = fs.readFileSync(path.join(root, "src/app/uploads/page.tsx"), "utf8");
  assert.match(page, /aggregateCreatorInfo\(selectedAccountIds\.tiktok \|\| \[\], ttCreatorInfoMap, ttAccountName\)/);
  assert.match(page, /creatorErrorText\(selectedAccountIds\.tiktok \|\| \[\], ttCreatorErrorsMap, ttAccountName\)/);
  assert.match(page, /tiktokValidationError\(\{ creatorError: ttCreatorError, aggregate: ttAggregate, choices: ttChoices, videoDuration \}\)/);
  assert.match(page, /withBrandedContentRule\(ttChoices\)/);
  assert.match(page, /body\.privacy_status = platform === "tiktok" \? ttPrivacyLevel : ytVisibility;/);
  // No second copy of the rules or of the fetch is left behind.
  for (const gone of ["const effectiveAllowComments", "privacy_level_options.includes", "/api/tiktok/creator-info", "type TtCreatorInfo", "Please select a privacy level for TikTok"]) {
    assert.ok(!page.includes(gone), `${gone} still in the composer`);
  }
});

// ---------------------------------------------------------------------------------------------
// Behaviour table captured from the composer (src/app/uploads/page.tsx at c68c66c) BEFORE the
// extraction. Every expected value below was derived by reading the composer's own code path:
// the ttAggregate useMemo, the ttCreatorError useMemo, the branded-content useEffect, the
// ttValidationError useMemo (after its selectedPlatforms guard) and the per-account
// tiktok_settings / privacy_status derivation in the submit loop. After Part 22b the composer
// calls these functions, so the same table describes what the composer does.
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
  assert.equal(val({ choices: native.EMPTY_TIKTOK_CHOICES, aggregate: agg(["a"], { a: info() }) }), "Please select a privacy level for TikTok");
  assert.equal(val({ choices: native.EMPTY_TIKTOK_CHOICES }), "Please select a privacy level for TikTok");
});

test("table: aggregate of creator info", () => {
  const cases = [
    {
      what: "single account keeps its options in TikTok's order and uses its nickname",
      ids: ["a"], map: { a: info({ nickname: "nick", privacy_level_options: [FOL, PUB, SELF, FRI] }) },
      expect: { ids: ["a"], privacyOptions: [FOL, PUB, SELF, FRI], anyCommentDisabled: false, allCommentDisabled: false, anyDuetDisabled: false,
        allDuetDisabled: false, anyStitchDisabled: false, allStitchDisabled: false, maxDuration: 600, canPost: true, nicknames: ["nick"],
        commentDisabledAccounts: [], duetDisabledAccounts: [], stitchDisabledAccounts: [], cannotPostAccounts: [] },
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
        commentDisabledAccounts: ["A1", "Beta"], duetDisabledAccounts: ["A1"], stitchDisabledAccounts: ["Beta"], cannotPostAccounts: [] },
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
      expect: { canPost: false, cannotPostAccounts: ["Alpha", "Beta"] },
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
      "These TikTok accounts can't currently post: Beta. Uncheck them or try again later."],
    ["no account can post", { aggregate: agg(["a", "b"], { a: info({ can_post: false }), b: info({ can_post: false }) }) },
      "Your TikTok account is not currently eligible to post. Please try again later."],
    ["cannot-post comes before no-overlap", { aggregate: agg(["a", "b"], { a: info({ can_post: false, privacy_level_options: [SELF] }), b: info({ privacy_level_options: [PUB] }) }) },
      "These TikTok accounts can't currently post: Alpha. Uncheck them or try again later."],
    ["no overlapping privacy options", { aggregate: agg(["a", "b"], { a: info({ privacy_level_options: [SELF] }), b: info({ privacy_level_options: [PUB] }) }) },
      "Your selected TikTok accounts have no overlapping privacy options (Alpha, Beta). Uncheck one and post separately."],
    ["no default privacy: nothing chosen blocks before anything else the user does", { choices: { ...native.EMPTY_TIKTOK_CHOICES, commercialToggle: true } },
      "Please select a privacy level for TikTok"],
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
  assert.equal(val({ aggregate: privateOnly, choices: cleared }), "Please select a privacy level for TikTok");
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
