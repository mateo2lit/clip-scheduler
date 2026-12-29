// Run: node --test scripts/test-api-v1-rollout.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { loadTs } from "./harness.mjs";

const T1 = "00000000-0000-4000-8000-000000000001";
const T2 = "00000000-0000-4000-8000-000000000002";
const load = (env) => loadTs("src/lib/apiV1/rollout.ts", { env });

test("API access: unset means nobody, otherwise the listed teams; * waits for the legal pages", () => {
  assert.equal(load({}).isApiEnabledForTeam(T1), false);
  assert.equal(load({ API_ACCESS_TEAM_IDS: "" }).isApiEnabledForTeam(T1), false);
  const all = load({ API_ACCESS_TEAM_IDS: "*" });
  assert.equal(all.isApiEnabledForTeam(T2), all.LEGAL_PAGES_COVER_AI_APPS);
  assert.equal(load({ API_ACCESS_TEAM_IDS: `*,${T1}` }).isApiEnabledForTeam(T1), true, "a listed team keeps working next to *");
  const r = load({ API_ACCESS_TEAM_IDS: ` ${T1} , other ` });
  assert.deepEqual([r.isApiEnabledForTeam(T1), r.isApiEnabledForTeam(T2)], [true, false]);
});

test("isApiEnabledForAnyone: true when the access list has any entry", () => {
  assert.equal(load({}).isApiEnabledForAnyone(), false);
  assert.equal(load({ API_ACCESS_TEAM_IDS: " , " }).isApiEnabledForAnyone(), false);
  assert.equal(load({ API_ACCESS_TEAM_IDS: T1 }).isApiEnabledForAnyone(), true);
  const all = load({ API_ACCESS_TEAM_IDS: "*" });
  assert.equal(all.isApiEnabledForAnyone(), all.LEGAL_PAGES_COVER_AI_APPS);
});

test("preview teams are listed explicitly; * does not mean everyone", () => {
  assert.equal(load({ API_PREVIEW_TEAM_IDS: T1 }).isPreviewTeam(T1), true);
  assert.equal(load({ API_PREVIEW_TEAM_IDS: "*" }).isPreviewTeam(T1), false);
});

test("default modes for public/beta teams", () => {
  const r = load({});
  const got = Object.fromEntries(["bluesky", "instagram", "facebook", "x", "youtube", "tiktok", "linkedin", "pinterest"].map((p) => [p, r.publishModeFor(p, T1)]));
  assert.deepEqual(got, { bluesky: "auto", instagram: "approval", facebook: "approval", x: "approval", youtube: "off", tiktok: "approval", linkedin: "off", pinterest: "approval" });
});

test("default modes for preview teams", () => {
  const r = load({ API_PREVIEW_TEAM_IDS: T1 });
  const got = Object.fromEntries(["bluesky", "instagram", "youtube", "tiktok", "linkedin", "pinterest"].map((p) => [p, r.publishModeFor(p, T1)]));
  assert.deepEqual(got, { bluesky: "auto", instagram: "approval", youtube: "approval", tiktok: "approval", linkedin: "approval", pinterest: "approval" });
  assert.equal(r.publishModeFor("youtube", T2), "off");
});

test("env overrides apply per tier; TikTok auto and junk entries are ignored", () => {
  const r = load({ API_PUBLISH_MODE: "youtube=approval, bluesky=approval, tiktok=auto, snapchat=auto, x=sometimes", API_PREVIEW_TEAM_IDS: T2, API_PUBLISH_MODE_PREVIEW: "tiktok=auto,instagram=off" });
  assert.equal(r.publishModeFor("youtube", T1), "approval");
  assert.equal(r.publishModeFor("bluesky", T1), "approval");
  assert.equal(r.publishModeFor("tiktok", T1), "approval");
  assert.equal(r.publishModeFor("x", T1), "approval");
  assert.equal(r.publishModeFor("tiktok", T2), "approval");
  assert.equal(r.publishModeFor("instagram", T2), "off");
  assert.deepEqual(JSON.parse(JSON.stringify(r.parseModeOverrides("tiktok=auto,linkedin=approval"))), { linkedin: "approval" });
});

test("override parsing: case-insensitive; a typo on a known platform never leaves it on auto", () => {
  const mode = (API_PUBLISH_MODE, platform = "bluesky") => load({ API_PUBLISH_MODE }).publishModeFor(platform, T1);
  assert.equal(mode("bluesky=off"), "off", "a valid entry still applies");
  assert.equal(mode("Bluesky=OFF"), "off", "keys and values are lowercased");
  assert.equal(mode(" bluesky = off "), "off");
  assert.equal(mode("bluesky=of"), "approval", "unrecognised mode: stricter of the default (auto) and approval");
  assert.equal(mode("bluesky:off"), "approval", "malformed entry for a known platform is downgraded too");
  assert.equal(mode("bluesky"), "approval");
  assert.equal(mode("youtube=of", "youtube"), "off", "a default of off stays off (it is already stricter than approval)");
  assert.equal(mode("myspace=off,bluesky=approval"), "approval", "an unknown platform is ignored; the rest still applies");
  assert.equal(mode("myspace=off"), "auto", "an unknown platform changes nothing");
  assert.equal(mode("tiktok=AUTO", "tiktok"), "approval", "TikTok is never auto, whatever the case");
  assert.equal(load({ API_PREVIEW_TEAM_IDS: T1, API_PUBLISH_MODE_PREVIEW: "tiktok=Auto" }).publishModeFor("tiktok", T1), "approval");
});

test("publishModeFor: a provider outside PLATFORMS is off", () => {
  const r = load({ API_PUBLISH_MODE: "snapchat=auto", API_PREVIEW_TEAM_IDS: T2 });
  assert.equal(r.publishModeFor("snapchat", T1), "off");
  assert.equal(r.publishModeFor("threads", T2), "off");
  assert.equal(r.publishModeFor("toString", T1), "off");
});

test("DEFAULT_PUBLISH_MODES is deep-frozen", () => {
  const r = load({});
  assert.ok(Object.isFrozen(r.DEFAULT_PUBLISH_MODES) && Object.isFrozen(r.DEFAULT_PUBLISH_MODES.public) && Object.isFrozen(r.DEFAULT_PUBLISH_MODES.preview));
  assert.throws(() => { r.DEFAULT_PUBLISH_MODES.public.bluesky = "off"; }, TypeError);
  assert.throws(() => { r.DEFAULT_PUBLISH_MODES.preview = {}; }, TypeError);
  assert.equal(r.DEFAULT_PUBLISH_MODES.public.bluesky, "auto");
  assert.equal(r.publishModeFor("bluesky", T1), "auto");
});

test("override parsing: quotes and spaces around the whole value or an entry are ignored", () => {
  const mode = (API_PUBLISH_MODE, platform = "bluesky") => load({ API_PUBLISH_MODE }).publishModeFor(platform, T1);
  for (const raw of ['"bluesky=off"', "'bluesky=off'", ' "bluesky=off" ', '"bluesky=off,x=off"', "\"bluesky=off\",'x=off'", ' " bluesky=off " ']) {
    assert.equal(mode(raw), "off", raw);
  }
  assert.equal(mode('"bluesky=off,x=off"', "x"), "off");
  assert.equal(mode("\"bluesky=off\",'x=off'", "x"), "off");
  assert.equal(load({ API_PREVIEW_TEAM_IDS: T1, API_PUBLISH_MODE_PREVIEW: "'youtube=off'" }).publishModeFor("youtube", T1), "off");
  // An unpaired quote at either end is dropped too (the entry would otherwise name no platform).
  assert.equal(mode('"bluesky=off'), "off");
  assert.equal(mode("bluesky=off'"), "off");
});

test("TikTok, YouTube, LinkedIn and Pinterest can never be set to auto, in either tier", () => {
  const all = "tiktok=auto,youtube=auto,linkedin=auto,pinterest=auto,bluesky=auto";
  const r = load({ API_PUBLISH_MODE: all, API_PUBLISH_MODE_PREVIEW: all, API_PREVIEW_TEAM_IDS: T2 });
  assert.deepEqual([...r.NEVER_AUTO_PLATFORMS].sort(), ["linkedin", "pinterest", "tiktok", "youtube"]);
  for (const p of r.NEVER_AUTO_PLATFORMS) {
    assert.equal(r.publishModeFor(p, T1), r.DEFAULT_PUBLISH_MODES.public[p], p);
    assert.equal(r.publishModeFor(p, T2), "approval", p);
  }
  assert.equal(r.publishModeFor("bluesky", T1), "auto");
});

test("the reason a platform is off is the true one: not open yet, or switched off", () => {
  const { platformOffReason, DEFAULT_PUBLISH_MODES } = load({});
  assert.match(platformOffReason("youtube"), /not open yet: ClipDash first has to confirm with YouTube/);
  assert.match(platformOffReason("linkedin"), /not open yet: LinkedIn limits automated posting/);
  assert.match(platformOffReason("instagram"), /^Posting to Instagram through AI apps and the API is switched off at the moment\.$/);
  // Every platform that is off by default has its own reason.
  for (const [p, mode] of Object.entries(DEFAULT_PUBLISH_MODES.public)) assert.equal(/not open yet/.test(platformOffReason(p)), mode === "off", p);
});
