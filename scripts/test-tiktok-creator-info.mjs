// Run: node --test scripts/test-tiktok-creator-info.mjs
// Before a TikTok post, the page asks whether the account may post. TikTok answers "no" with an
// error code, not a field; the page then shows why and keeps posting blocked.
// https://developers.tiktok.com/doc/content-posting-api-reference-query-creator-info
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import ts from "typescript";
import { fakeSupabase } from "./fakeSupabase.mjs";
import { loadModule, loadTs, nextServer, root, teamAuthAs } from "./harness.mjs";

async function ask(answer) {
  const network = loadModule("src/lib/tiktokCreatorInfo.ts", {
    "next/server": nextServer,
    "@/lib/supabaseAdmin": { supabaseAdmin: fakeSupabase({ platform_accounts: [{ id: "a1", team_id: "t1", provider: "tiktok", refresh_token: "r" }] }).client },
    "@/lib/tiktok": { getTikTokAccessToken: () => {} },
    "@/lib/freshAccountToken": { freshAccountToken: async () => "tok" },
    "@/lib/postErrorMessages": loadTs("src/lib/postErrorMessages.ts"),
  }, { network: answer ? [answer] : [] });
  const { exports } = loadModule("src/app/api/tiktok/creator-info/route.ts", {
    "next/server": nextServer, "@/lib/teamAuth": teamAuthAs({ userId: "u", teamId: "t1", role: "owner" }), "@/lib/tiktokCreatorInfo": network.exports,
  });
  const res = await exports.GET(new Request("https://clipdash.test/api/tiktok/creator-info?accountId=a1"));
  return { status: res.status, body: JSON.parse(JSON.stringify(await res.json())) };
}
const refusal = (code, status = 200) => ({ status, body: { data: {}, error: { code, message: "raw text", log_id: "20261226" } } });

test("an account that may post gets its settings", async () => {
  const { body } = await ask({ body: { data: { creator_nickname: "Me", privacy_level_options: ["SELF_ONLY"], comment_disabled: true, max_video_post_duration_sec: 600 }, error: { code: "ok" } } });
  assert.deepEqual(body.creator_info, {
    nickname: "Me", privacy_level_options: ["SELF_ONLY"], comment_disabled: true, duet_disabled: false, stitch_disabled: false, max_video_post_duration_sec: 600, can_post: true,
  });
});

test("the three refusals come back as can't post, with a reason and every field filled in", async () => {
  for (const [code, reason] of [["spam_risk_too_many_posts", /daily posting limit.*tomorrow/], ["spam_risk_user_banned_from_posting", /blocked this account from posting/], ["reached_active_user_cap", /daily limit for posts from ClipDash/]]) {
    for (const status of [200, 403]) {
      const { status: got, body } = await ask(refusal(code, status));
      assert.equal(got, 200, code);
      assert.equal(body.ok, true);
      assert.equal(body.creator_info.can_post, false);
      assert.match(body.creator_info.reason, reason);
      assert.deepEqual(body.creator_info.privacy_level_options, []);
      assert.equal(body.creator_info.max_video_post_duration_sec, 0);
    }
  }
});

test("any other problem is one plain sentence", async () => {
  const cases = [
    [refusal("access_token_invalid", 401), /reconnect/i],
    [refusal("rate_limit_exceeded", 429), /rate limit hit/],
    [refusal("internal_error", 500), /server error/],
    [refusal("something_new", 400), /^Couldn't load this account's TikTok settings$/],
    [refusal("something_new"), /^Couldn't load this account's TikTok settings$/],
    [{ body: {} }, /^Couldn't load this account's TikTok settings$/],
    [null, /./],
  ];
  for (const [answer, expected] of cases) {
    const { status, body } = await ask(answer);
    assert.equal(status, 502);
    assert.equal(body.ok, false);
    assert.match(body.error, expected);
    assert.doesNotMatch(body.error, /[{}"]|raw text|log_id/);
  }
});

// ── The upload page ──
// Runs the page's own code for this, cut out of the component, with stand-ins for its state.

const page = fs.readFileSync(path.join(root, "src/app/uploads/page.tsx"), "utf8");
function cut(from, to) {
  const start = page.indexOf(from);
  const end = page.indexOf(to, start);
  assert.ok(start > 0 && end > start, `not found: ${from}`);
  return page.slice(start, end);
}
function run(code, result, scope) {
  const js = ts.transpileModule(code, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext } }).outputText;
  return new Function(...Object.keys(scope), `${js}\nreturn ${result};`)(...Object.values(scope));
}
const info = (over = {}) => ({ nickname: null, privacy_level_options: ["SELF_ONLY"], comment_disabled: false, duet_disabled: false, stitch_disabled: false, max_video_post_duration_sec: 0, can_post: true, ...over });
const refused = (reason) => info({ can_post: false, privacy_level_options: [], reason });

/** What the page says about the selected accounts, and why it blocks posting (null when it doesn't). */
function pageState(infos, { errors = {}, ...over } = {}) {
  const ids = [...new Set([...Object.keys(infos), ...Object.keys(errors)])];
  const scope = {
    useMemo: (f) => f(), selectedPlatforms: ["tiktok"], selectedAccountIds: { tiktok: ids }, ttCreatorInfoMap: infos, ttCreatorErrorsMap: errors,
    platformAccountsList: { tiktok: ids.map((id) => ({ id, profileName: `Name ${id}` })) },
    ttPrivacyLevel: "SELF_ONLY", ttCommercialToggle: false, ttBrandOrganic: false, ttBrandContent: false, videoDuration: 10, ttConsentChecked: true, ttContentRightsChecked: true,
    ...over,
  };
  const code = cut("const ttCreatorLoading =", "useEffect(") + cut("const ttAggregate = useMemo", "// Enforce branded content") +
    cut("const ttProblem = useMemo", "async function extractVideoThumbnail");
  return run(code, "{ ttAggregate, ttValidationError, action: ttProblem?.action }", scope);
}

test("the upload page blocks posting with TikTok's reason, and names the account when there are several", () => {
  assert.equal(pageState({ a: info() }).ttValidationError, null);
  assert.equal(pageState({ a: refused("Daily limit reached") }).ttValidationError, "Daily limit reached");
  assert.equal(pageState({ a: refused("Daily limit reached"), b: info() }).ttValidationError, "Name a: Daily limit reached");
  assert.match(pageState({ a: info({ can_post: false }) }).ttValidationError, /doesn't let this account post/);
  assert.match(page, /const publishBlocked = [^;]*!!ttValidationError/);
});

test("the audience is chosen from every account's answer, then both confirmations are required", () => {
  const accounts = {
    a: info({ privacy_level_options: ["SELF_ONLY", "MUTUAL_FOLLOW_FRIENDS"] }),
    b: info({ privacy_level_options: ["PUBLIC_TO_EVERYONE", "SELF_ONLY"] }),
  };
  const choose = (over) => pageState(accounts, { ttConsentChecked: false, ttContentRightsChecked: false, ...over });
  const open = choose({ ttPrivacyLevel: "" });
  assert.deepEqual(open.ttAggregate.privacyOptions, ["SELF_ONLY"]);
  assert.deepEqual(open.action, { target: "tt-visibility", label: "Choose who can watch" });
  assert.deepEqual(choose({ ttPrivacyLevel: "PUBLIC_TO_EVERYONE" }).action, open.action);
  assert.deepEqual(choose({}).action, { target: "tt-consent", label: "Confirm your TikTok post" });
  assert.equal(choose({ ttContentRightsChecked: true }).action.target, "tt-consent");
  assert.deepEqual(choose({ ttConsentChecked: true }).action, { target: "tt-rights", label: "Confirm your TikTok post" });
  assert.equal(choose({ ttConsentChecked: true, ttContentRightsChecked: true }).ttValidationError, null);
  assert.equal(choose({ selectedPlatforms: ["youtube"] }).ttValidationError, null);
});

test("missing answers, disjoint audiences, duration and disclosure still stop TikTok posts", () => {
  const accounts = { a: info() };
  const pending = pageState(accounts, { selectedAccountIds: { tiktok: ["a", "pending"] } });
  assert.match(pending.ttValidationError, /Checking/);
  assert.equal(pending.action, undefined);
  assert.match(pageState({ ...accounts, b: info({ privacy_level_options: ["PUBLIC_TO_EVERYONE"] }) }).ttValidationError, /no overlapping/);
  assert.match(pageState({ ...accounts, b: info({ max_video_post_duration_sec: 5 }) }).ttValidationError, /maximum duration of 5s/);
  assert.equal(pageState(accounts, { ttCommercialToggle: true }).action.target, "tt-disclosure");
  assert.equal(pageState(accounts, { ttCommercialToggle: true, ttBrandOrganic: true }).ttValidationError, null);
  assert.match(pageState(accounts, { ttCommercialToggle: true, ttBrandContent: true }).ttValidationError, /Private/);
  const branded = { a: info({ privacy_level_options: ["SELF_ONLY", "PUBLIC_TO_EVERYONE"] }) };
  assert.equal(pageState(branded, { ttCommercialToggle: true, ttBrandContent: true }).action.target, "tt-visibility");
  assert.equal(pageState(branded, { ttCommercialToggle: true, ttBrandContent: true, ttPrivacyLevel: "PUBLIC_TO_EVERYONE" }).ttValidationError, null);
});

/** The page's loader and "Check again", with TikTok's answer under the test's control. */
function checker({ infos = {}, errors = {}, selected = Object.keys({ ...infos, ...errors }), answer }) {
  const state = { infos, errors, rechecking: [] };
  const asked = [];
  const scope = {
    selectedAccountIds: { tiktok: selected }, ttCreatorInfoMap: infos, ttCreatorErrorsMap: errors,
    setTtCreatorInfoMap: (f) => { state.infos = f(state.infos); },
    setTtCreatorErrorsMap: (f) => { state.errors = f(state.errors); },
    setTtRechecking: (v) => state.rechecking.push(v),
    supabase: { auth: { getSession: async () => ({ data: { session: { access_token: "tok" } } }) } },
    fetch: async (url) => {
      const id = new URL(url, "https://clipdash.test").searchParams.get("accountId");
      asked.push(id);
      state.duringCheck = pageState(state.infos, { errors: state.errors }).ttValidationError;
      return Response.json(answer(id));
    },
  };
  return { state, asked, ...run(cut("async function loadTtCreatorInfo", "const selectedTtAccountIdsKey ="), "{ loadTtCreatorInfo, recheckTikTok }", scope) };
}

test("Check again asks only about blocked accounts and keeps posting blocked until the answer is yes", async () => {
  const c = checker({ infos: { a: refused("Daily limit reached"), ok: info() }, errors: { e: "Couldn't load" }, answer: () => ({ ok: true, creator_info: info() }) });
  await c.recheckTikTok();
  assert.deepEqual(c.asked, ["a", "e"]);
  assert.ok(c.state.duringCheck, "still blocked while asking");
  assert.deepEqual(c.state.errors, {});
  assert.equal(pageState(c.state.infos, { errors: c.state.errors }).ttValidationError, null);
  assert.deepEqual(c.state.rechecking, [true, false]);
});

test("a check that fails, or is no longer wanted, never unblocks an account", async () => {
  const failed = checker({ infos: { a: refused("Daily limit reached") }, answer: () => ({ ok: false, error: "TikTok had a server error" }) });
  await failed.recheckTikTok();
  assert.match(pageState(failed.state.infos, { errors: failed.state.errors }).ttValidationError, /server error/);
  const left = checker({ answer: () => ({ ok: true, creator_info: info() }) });
  await left.loadTtCreatorInfo("a", "tok", () => true);
  assert.deepEqual(left.state.infos, {});
});

test("both TikTok boxes offer Check again, and a refused account isn't blamed on privacy options", () => {
  const box = (from) => cut(from, "</button>");
  for (const from of ["{ttCreatorError && (", "{ttAggregate && !ttAggregate.canPost && ("]) assert.match(box(from), /onClick=\{recheckTikTok\}/);
  assert.match(box("{ttAggregate && !ttAggregate.canPost && ("), /ttAggregate\.cannotPostReasons\.join/);
  assert.match(page, /ttAggregate\.canPost && ttAggregate\.privacyOptions\.length === 0 && \(\s*<p[^>]*>Your selected TikTok accounts/);
});
