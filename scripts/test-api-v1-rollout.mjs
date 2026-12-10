// Run: node --test scripts/test-api-v1-rollout.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { loadTs } from "./harness.mjs";

const T1 = "00000000-0000-4000-8000-000000000001";
const T2 = "00000000-0000-4000-8000-000000000002";
const load = (env) => loadTs("src/lib/apiV1/rollout.ts", { env });

test("API access: unset means nobody, * means everyone, otherwise the listed teams", () => {
  assert.equal(load({}).isApiEnabledForTeam(T1), false);
  assert.equal(load({ API_ACCESS_TEAM_IDS: "" }).isApiEnabledForTeam(T1), false);
  assert.equal(load({ API_ACCESS_TEAM_IDS: "*" }).isApiEnabledForTeam(T2), true);
  const r = load({ API_ACCESS_TEAM_IDS: ` ${T1} , other ` });
  assert.deepEqual([r.isApiEnabledForTeam(T1), r.isApiEnabledForTeam(T2)], [true, false]);
});

test("isApiEnabledForAnyone: true when the access list has any entry", () => {
  assert.equal(load({}).isApiEnabledForAnyone(), false);
  assert.equal(load({ API_ACCESS_TEAM_IDS: " , " }).isApiEnabledForAnyone(), false);
  assert.equal(load({ API_ACCESS_TEAM_IDS: T1 }).isApiEnabledForAnyone(), true);
  assert.equal(load({ API_ACCESS_TEAM_IDS: "*" }).isApiEnabledForAnyone(), true);
});

test("preview teams are listed explicitly; * does not mean everyone", () => {
  assert.equal(load({ API_PREVIEW_TEAM_IDS: T1 }).isPreviewTeam(T1), true);
  assert.equal(load({ API_PREVIEW_TEAM_IDS: "*" }).isPreviewTeam(T1), false);
});

test("default modes for public/beta teams", () => {
  const r = load({});
  const got = Object.fromEntries(["bluesky", "instagram", "facebook", "x", "youtube", "tiktok", "linkedin", "pinterest"].map((p) => [p, r.publishModeFor(p, T1)]));
  assert.deepEqual(got, { bluesky: "auto", instagram: "approval", facebook: "approval", x: "approval", youtube: "off", tiktok: "off", linkedin: "off", pinterest: "off" });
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
  assert.equal(r.publishModeFor("tiktok", T1), "off");
  assert.equal(r.publishModeFor("x", T1), "approval");
  assert.equal(r.publishModeFor("tiktok", T2), "approval");
  assert.equal(r.publishModeFor("instagram", T2), "off");
  assert.deepEqual(JSON.parse(JSON.stringify(r.parseModeOverrides("tiktok=auto,linkedin=approval"))), { linkedin: "approval" });
});
