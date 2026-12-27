// Run: node --test scripts/test-upload-defaults.mjs
// What the upload page fills in by itself: which account, when to post, and who can see a YouTube video.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import ts from "typescript";
import { createRequire } from "node:module";
import { callRoute, loadTs, nextServer, root, teamAuthAs, UPLOAD_COLUMNS } from "./harness.mjs";
import { fakeSupabase } from "./fakeSupabase.mjs";
import { postSettingsHref } from "../src/lib/settingsTabs.ts";

const require = createRequire(import.meta.url);
const lib = loadTs("src/lib/uploadDefaults.ts");
const page = fs.readFileSync(path.join(root, "src/app/uploads/page.tsx"), "utf8").replace(/\r\n/g, "\n");
const plain = (v) => JSON.parse(JSON.stringify(v ?? null));
const acct = (...ids) => ids.map((id) => ({ id }));
const post = (over = {}) => ({ id: "p1", group_id: "g1", provider: "youtube", platform_account_id: "yt1", privacy_status: "public", ...over });

test("the only connected account is selected, whether or not the person posted before", () => {
  const expected = { platforms: ["tiktok"], accountIds: { tiktok: ["tt1"] } };
  for (const past of [[], null, [post()]]) assert.deepEqual(plain(lib.startSelection({ tiktok: acct("tt1") }, past)), expected);
});

test("with several accounts and nothing posted before, or no way to tell, the choice stays open", () => {
  for (const connected of [{ tiktok: acct("tt1"), youtube: acct("yt1") }, { youtube: acct("yt1", "yt2") }, {}]) {
    assert.equal(lib.startSelection(connected, []), null);
    assert.equal(lib.startSelection(connected, null), null);
  }
});

test("with several accounts, the ones the last post went to are selected again", () => {
  const connected = { youtube: acct("yt1", "yt2"), tiktok: acct("tt1"), x: acct("x1", "x2") };
  const past = [post({ platform_account_id: "yt2" }), post({ id: "p2", provider: "x", platform_account_id: "x1" }), post({ id: "p3", group_id: "g0", provider: "tiktok", platform_account_id: "tt1" })];
  assert.deepEqual(plain(lib.startSelection(connected, past)), { platforms: ["youtube", "x"], accountIds: { youtube: ["yt2"], x: ["x1"] } });
  // One that was disconnected since is left out, and none left means no selection.
  assert.deepEqual(plain(lib.startSelection({ youtube: acct("yt1"), x: acct("x1") }, past)), { platforms: ["x"], accountIds: { x: ["x1"] } });
  assert.equal(lib.startSelection({ linkedin: acct("l1"), bluesky: acct("b1") }, past), null);
});

test("X gets one account even when an old post names two, and a post without a group stands alone", () => {
  const both = [post({ provider: "x", platform_account_id: "x1" }), post({ id: "p2", provider: "x", platform_account_id: "x2" })];
  assert.deepEqual(plain(lib.startSelection({ x: acct("x1", "x2") }, both).accountIds), { x: ["x1"] });
  const alone = [post({ group_id: null }), post({ id: "p2", group_id: null, provider: "tiktok", platform_account_id: "tt1" })];
  assert.deepEqual(plain(lib.startSelection({ youtube: acct("yt1"), tiktok: acct("tt1") }, alone).platforms), ["youtube"]);
});

test("a first post is only one that is certain: drafts and other people's posts don't count, a failed read does", async () => {
  const row = (over) => ({ ...post(), user_id: "me", status: "posted", created_at: "2026-12-01T00:00:00Z", ...over });
  const read = async (rows) => lib.readPastPosts(fakeSupabase({ scheduled_posts: rows }, { columns: { scheduled_posts: ["id", "user_id", "group_id", "provider", "platform_account_id", "privacy_status", "status", "created_at"] } }).client, "me");
  assert.equal(lib.isFirstPost(await read([])), true);
  assert.equal(lib.isFirstPost(await read([row({ status: "draft" }), row({ id: "p2", user_id: "teammate" })])), true);
  for (const status of ["posted", "scheduled", "failed", "posting", "ig_processing"]) assert.equal(lib.isFirstPost(await read([row({ status })])), false, status);
  const newest = await read([row(), row({ id: "p2", created_at: "2026-12-05T00:00:00Z" })]);
  assert.equal(newest[0].id, "p2");
  assert.deepEqual(Object.keys(newest[0]).sort(), ["group_id", "id", "platform_account_id", "privacy_status", "provider"]);

  const broken = { from: () => new Proxy({}, { get: (_, p, self) => (p === "then" ? (r) => r({ data: null, error: { message: "down" } }) : () => self) }) };
  assert.equal(await lib.readPastPosts(broken, "me"), null);
  assert.equal(await lib.readPastPosts({ from() { throw new Error("offline"); } }, "me"), null);
  assert.equal(lib.isFirstPost(null), false);
});

test("the page posts a first post now, and keeps the next full hour for everyone else", () => {
  assert.match(page, /useState<"now" \| "scheduled">\("scheduled"\)/);
  assert.match(page, /firstPost\.current = isFirstPost\(past\);\n\s*if \(firstPost\.current && ![^\n]*\.has\("draft"\)\) setScheduleType\("now"\);/);
  assert.match(page, /window\.location\.href = firstPost\.current \? `\/uploads\/done\?group=\$\{groupId\}` : "\/scheduled";/);
});

test("TikTok's own choices still start empty", () => {
  assert.match(page, /const \[ttPrivacyLevel, setTtPrivacyLevel\] = useState\(""\)/);
  assert.doesNotMatch(page, /setTtPrivacyLevel\(s\.privacy_level\)/);
  assert.match(page, /setTtPrivacyLevel\(""\);\s*setTtConsentChecked\(false\);\s*setTtContentRightsChecked\(false\);\s*}, \[selectedTtAccountIdsKey\]/);
  for (const name of ["AllowComments", "AllowDuet", "AllowStitch", "CommercialToggle", "BrandOrganic", "BrandContent", "ConsentChecked", "ContentRightsChecked"]) {
    assert.match(page, new RegExp(`setTt${name}\\] = useState\\(false\\)`), name);
  }
  assert.doesNotMatch(fs.readFileSync(path.join(root, "src/lib/uploadDefaults.ts"), "utf8"), /ttPrivacy|SELF_ONLY/);
});

test("YouTube visibility starts with the last real choice, and with none when there wasn't one", () => {
  assert.equal(lib.startVisibility(null, []), "");
  assert.equal(lib.startVisibility(null, null), "");
  assert.equal(lib.startVisibility("nonsense", null), "");
  for (const v of ["public", "unlisted", "private"]) assert.equal(lib.startVisibility(v, [post({ privacy_status: "public" })]), v);
  assert.equal(lib.startVisibility(null, [post({ provider: "x", privacy_status: null }), post({ privacy_status: "unlisted" })]), "unlisted");
  // Private used to be filled in without asking.
  assert.equal(lib.startVisibility(null, [post({ privacy_status: "private" })]), "");
});

test("a video can't go to YouTube until someone chose who can see it", () => {
  const problem = (over) => lib.visibilityProblem({ isVideo: true, platforms: ["youtube", "x"], visibility: "", ...over });
  assert.match(problem({}), /Choose who can see your YouTube video/);
  assert.equal(problem({ visibility: "private" }), null);
  assert.equal(problem({ platforms: ["x"] }), null);
  assert.equal(problem({ isVideo: false }), null);
  assert.match(page, /const publishBlocked = [^;]*!!ytVisibilityProblem/);
  assert.match(page, /if \(!asDraft && ytVisibilityProblem\)/);
  assert.match(page, /useState<Privacy \| "">\(""\)/);
});

test("the three native radios start empty and describe the selected audience", () => {
  const { YouTubeVisibility } = loadTs("src/components/uploads/YouTubeVisibility.tsx", { mocks: { "react/jsx-runtime": require("react/jsx-runtime") } });
  const render = (value) => require("react-dom/server").renderToStaticMarkup(require("react").createElement(YouTubeVisibility, { value, onChange() {} }));
  const open = render("");
  assert.match(open, /<legend[^>]*>Who can see this on YouTube\?/);
  assert.equal(open.match(/<input\b(?=[^>]*\btype="radio")(?=[^>]*\bname="yt-visibility")[^>]*>/g)?.length, 3);
  assert.doesNotMatch(open, / checked=/);
  assert.match(open, /remember it for next time/);
  for (const [choice, hint] of [["public", "Anyone can find"], ["unlisted", "people with the link"], ["private", "Only you can watch"]]) {
    const html = render(choice);
    assert.equal(html.match(/ checked=""/g)?.length, 1);
    assert.ok(html.match(/<input[^>]* checked=""[^>]*>/)?.[0].includes(`value="${choice}"`));
    assert.ok(html.includes(hint));
  }
  assert.equal(page.match(/<YouTubeVisibility /g)?.length, 1);
  assert.ok(page.indexOf("Publish to</h2>") < page.indexOf("<YouTubeVisibility "));
  assert.ok(page.indexOf("<YouTubeVisibility ") < page.indexOf('htmlFor="video-title"'));
  assert.doesNotMatch(page, /Who can see it\?|onClick=\{focusVisibility\}/);
});

test("TikTok asks under the accounts, shows only returned choices and never defaults to the first one", () => {
  const { TikTokVisibility } = loadTs("src/components/uploads/TikTokVisibility.tsx", { mocks: { "react/jsx-runtime": require("react/jsx-runtime") } });
  const render = (props) => require("react-dom/server").renderToStaticMarkup(require("react").createElement(TikTokVisibility, {
    options: ["FOLLOWER_OF_CREATOR", "SELF_ONLY"], value: "", onChange() {}, ...props,
  }));
  const empty = render({});
  assert.match(empty, /for="tt-visibility"[^>]*>Who can watch this on TikTok\?/);
  assert.match(empty, /<select id="tt-visibility" required=""/);
  assert.match(empty, /<option value=""[^>]*selected=""/);
  assert.match(empty, />Followers</);
  assert.doesNotMatch(empty, /Friends|Everyone/);
  assert.match(render({ value: "FOLLOWER_OF_CREATOR" }), /value="FOLLOWER_OF_CREATOR"[^>]*selected=""/);
  assert.match(render({ value: "PUBLIC_TO_EVERYONE" }), /<option value=""[^>]*selected=""/);
  assert.match(render({ branded: true }), /value="SELF_ONLY" disabled=""[^>]*>Private — unavailable for branded content/);
  const loading = render({ options: [], loading: true });
  assert.match(loading, /<select[^>]*disabled=""/);
  assert.doesNotMatch(loading, /Everyone|Friends|Followers|Private/);
  assert.equal(page.match(/<TikTokVisibility/g)?.length, 1);
  assert.ok(page.indexOf("<YouTubeVisibility ") < page.indexOf("<TikTokVisibility"));
  assert.ok(page.indexOf("<TikTokVisibility") < page.indexOf('htmlFor="video-title"'));
  assert.match(page, /options=\{ttCreatorLoading \? \[\] : ttAggregate\?\.privacyOptions \?\? \[\]\}/);
});

test("only a successful account load can tell us a destination needs connecting", () => {
  const selected = ["youtube", "instagram"];
  for (const rows of [null, undefined, {}]) {
    const lists = lib.uploadAccounts(rows);
    assert.equal(lists, null);
    assert.deepEqual(plain(lib.postAccounts(lists, selected, {})), { preview: {}, disconnected: [], unpicked: [] });
  }
  const lists = lib.uploadAccounts([
    { provider: "youtube", id: "old", needs_reconnect: true },
    { provider: "youtube", id: "working", profile_name: "Test channel" },
    { provider: "instagram", id: "expired", needs_reconnect: true },
  ]);
  const ids = lib.accountChoices(lists);
  assert.deepEqual(plain(ids), { youtube: ["working"] });
  assert.deepEqual(plain(lib.postAccounts(lists, selected, ids).disconnected), ["instagram"]);
  assert.deepEqual(plain(lib.postAccounts({}, selected, {}).disconnected), selected);
  assert.deepEqual(plain(lib.postAccounts(lists, selected, { youtube: ["old"] }).unpicked), ["youtube"]);
});

test("the preview follows the chosen account and a return from Settings keeps that choice", () => {
  const lists = lib.uploadAccounts(["youtube", "facebook", "x"].flatMap((provider) =>
    ["first", "second"].map((id) => ({ provider, id, profile_name: id, avatar_url: id + ".jpg" }))));
  const defaults = lib.accountChoices(lists);
  assert.deepEqual(plain(defaults), { youtube: ["first", "second"], facebook: [], x: [] });
  const ids = lib.accountChoices(lists, { youtube: ["second"], x: [] });
  const { preview, unpicked } = lib.postAccounts(lists, ["youtube", "x"], ids);
  assert.deepEqual(plain(preview), { youtube: { id: "second", profileName: "second", avatarUrl: "second.jpg" } });
  assert.deepEqual(plain(unpicked), ["x"]);
  assert.equal(lib.postAccounts(lists, ["youtube"], { youtube: ["second", "first"] }).preview.youtube.id, "second");
  assert.equal(lib.postAccounts(lists, ["youtube"], { youtube: ["old"] }).preview.youtube, undefined);
});

test("a stored upload gets the same title as a new file", () => {
  const { videoName } = loadTs("src/lib/uploadList.ts");
  const name = videoName("team/1734054200123-My_first-video.v2.mp4");
  assert.equal(name, "My_first-video.v2.mp4");
  assert.equal(lib.uploadTitle(name), "My first video.v2");
  assert.match(page, /const name = videoName\(uploadJson\.upload\.file_path\);\s*setSavedVideoName\(name\)/);
  assert.match(page, /autoTitle\.current = uploadTitle\(name\)/);
  assert.match(page, /autoTitle\.current = uploadTitle\(file\.name\)/);
  assert.match(page, /Go back to Drafts and try again/);
  assert.doesNotMatch(page, /"Uploaded video"/);
});

test("new and stored uploads use the Drafts size formatter", () => {
  assert.match(page, /videoSize\(uploadFileSize \?\? file\?\.size\)/);
});

test("a regular YouTube preview shows a real duration or no badge", () => {
  const React = require("react");
  const { default: Panel } = loadTs("src/app/uploads/PostPreviewPanel.tsx", { mocks: {
    react: React, "react/jsx-runtime": require("react/jsx-runtime"),
  } });
  const render = (duration) => require("react-dom/server").renderToStaticMarkup(React.createElement(Panel, {
    selectedPlatforms: ["youtube"], platformAccounts: { youtube: { profileName: "Second channel" } },
    titleOverrides: {}, descriptionOverrides: {}, title: "Clip", description: "", hashtags: [],
    ytIsShort: false, durationLabel: lib.videoLength(duration),
  }));
  for (const unknown of [null, 0, -1, NaN, Infinity]) assert.equal(lib.videoLength(unknown), null);
  assert.equal(lib.videoLength(0.3), "0:01");
  assert.equal(lib.videoLength(3599.8), "1:00:00");
  assert.doesNotMatch(render(null), /0:00/);
  assert.match(render(94), />1:34</);
  assert.match(render(94), /Second channel/);
});

test("post errors identify the destination once", () => {
  assert.equal(lib.postError("youtube", null, "YouTube: Check the title."), "YouTube: Check the title.");
  assert.equal(lib.postError("youtube", null, "Connect YouTube to publish this post."), "Connect YouTube to publish this post.");
  assert.equal(lib.postError("youtube", "Second", "YouTube: Check the title."), "YouTube (Second): Check the title.");
  assert.equal(lib.postError("instagram", null, "Please try again."), "Instagram: Please try again.");
});

// Render a section of the editor with the same JSX used on the page.
function sectionView(start, end, scope) {
  const from = page.indexOf(start);
  const to = page.indexOf(end, from);
  assert.ok(from > 0 && to > from, start);
  const source = `const view = <>${page.slice(from, to)}</>;`;
  const js = ts.transpileModule(source, { fileName: "section.tsx", compilerOptions: {
    target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.React,
  } }).outputText;
  return new Function("React", ...Object.keys(scope), `${js}\nreturn view;`)(require("react"), ...Object.values(scope));
}

function section(start, end, scope) {
  return require("react-dom/server").renderToStaticMarkup(sectionView(start, end, scope));
}

test("the thumbnail size hint waits for dimensions and stays off vertical videos", () => {
  const hint = (videoWidth, videoHeight, videoIsVertical = false) => section(
    '<p className="text-sm text-white">Thumbnail</p>', '<label className="mt-2 inline-flex',
    { videoWidth, videoHeight, videoIsVertical }
  );
  assert.match(hint(1920, 1080), /1280x720 recommended/);
  assert.doesNotMatch(hint(null, null), /recommended/);
  assert.doesNotMatch(hint(1080, 1920), /recommended/);
  assert.doesNotMatch(hint(1920, 1080, true), /recommended/);
});

test("the playlist field distinguishes no channel from multiple channels", () => {
  const playlist = (...ytChannels) => section("{ytSingleAccountId ? (", "\n                    </div>", {
    ytChannels, ytSingleAccountId: ytChannels.length === 1 ? ytChannels[0] : null,
    ytPlaylists: [], ytPlaylistsFor: "a", ytPlaylistId: "",
  });
  assert.match(playlist(), /Choose a channel first\./);
  assert.doesNotMatch(playlist(), /single YouTube channel|<select/);
  assert.match(playlist("a"), /<select id="yt-playlist"/);
  assert.match(playlist("a", "b"), /Select a single YouTube channel to add this video to a playlist\./);
});

test("the main action resolves plan, connections, account choices and both audiences in order", () => {
  const state = {
    planBlocked: true, checkingPlan: false, teamLoading: false, role: "owner", planPastDue: false, canStartTrial: true,
    noAccounts: false, disconnected: ["youtube"], unpicked: ["facebook"], selectedPlatforms: ["tiktok", "youtube", "facebook"],
    ytVisibilityProblem: "Choose who can see it", tikTokAction: { target: "tt-visibility", label: "Choose who can watch" },
  };
  const next = (over) => plain(lib.nextPostAction({ ...state, ...over }));
  assert.equal(next({ checkingPlan: true }).kind, "wait");
  assert.deepEqual(next(), { kind: "settings", tab: "subscription", label: "Start free trial" });
  assert.equal(next({ role: "member" }).target, "plan-help");
  assert.equal(next({ planPastDue: true }).kind, "billing");
  state.planBlocked = false;
  assert.deepEqual(next(), { kind: "settings", tab: "connected", label: "Connect YouTube" });
  assert.equal(next({ disconnected: ["tiktok"] }).label, "Connect TikTok");
  assert.equal(next({ role: "member" }).target, "connect-help");
  state.disconnected = [];
  assert.equal(next().target, "accounts-facebook");
  state.unpicked = [];
  assert.deepEqual(next(), { kind: "focus", target: "yt-visibility", label: "Choose who can see it" });
  state.ytVisibilityProblem = null;
  assert.deepEqual(next(), { kind: "focus", ...state.tikTokAction });
  state.tikTokAction = undefined;
  assert.equal(next(), null);
  assert.equal(next({ selectedPlatforms: [] }).target, "publish-to");
  assert.equal(next({ selectedPlatforms: [], noAccounts: true }).label, "Connect account");
});

test("the bottom bar guides the user without publishing or repeating the visibility warning", () => {
  const React = require("react");
  const icon = () => null;
  const clicks = [];
  const render = (over) => {
    const view = sectionView("{/* Action Buttons */}", "\n          </div>\n\n          {widePreview", {
      ...lib, ...loadTs("src/lib/uploadPageRules.ts"), actionBarRef: null, scheduling: false, teamLoading: false, role: "owner",
      planBlocked: false, checkingPlan: false, planPastDue: false, canStartTrial: false, openingPortal: false,
      selectedPlatforms: ["youtube"], disconnected: [], noAccounts: false, unpicked: [], accountProblem: null,
      verticalEnabled: false, conversionStatus: "idle", burnJobId: null, burnStatus: "idle", scheduleType: "now",
      ttProblem: null, ttValidationError: null, ytVisibilityProblem: "Choose a YouTube audience", captionProblem: null,
      pinBoardProblem: null, scheduleTimePassed: false, Clock: icon, CaretDown: icon, Eye: icon, Warning: icon, Lock: icon,
      YouTubeUploadNotice: ({ buttonLabel }) => `notice for ${buttonLabel}`,
      settingsLink: (tab) => ({ href: postSettingsHref(tab), target: "_blank" }),
      focusPostField: (id) => clicks.push(id), handleSchedule: (draft) => clicks.push(draft), ...over,
    });
    const html = require("react-dom/server").renderToStaticMarkup(view);
    const buttons = [];
    function visit(node) {
      if (!React.isValidElement(node)) return;
      if (node.type === "button" || node.type === "a") buttons.push(node.props);
      React.Children.forEach(node.props.children, visit);
    }
    visit(view);
    return { html, main: buttons.at(-1) };
  };
  const connect = render({ disconnected: ["youtube"], accountProblem: "Connect YouTube" });
  assert.match(connect.html, /Connect YouTube/);
  assert.equal(connect.main.href, "/settings?tab=connected&from=post");
  assert.match(page, /href: postSettingsHref\(tab\)/);
  assert.equal(connect.main.target, "_blank");
  const yt = render({ captionProblem: "Too long" });
  assert.equal(yt.main.disabled, false);
  assert.match(yt.html, /role="status"[^>]*><span class="sr-only">Choose a YouTube audience/);
  assert.doesNotMatch(yt.html, /Too long|Who can see it\?/);
  assert.equal(yt.main["aria-controls"], "yt-visibility");
  yt.main.onClick();
  for (const target of ["tt-visibility", "tt-consent", "tt-rights"]) {
    const tt = render({ ytVisibilityProblem: null, selectedPlatforms: ["tiktok"], ttValidationError: "Required",
      ttProblem: { action: { target, label: "Continue" } } });
    assert.equal(tt.main.disabled, false);
    assert.equal(tt.main["aria-controls"], target);
    tt.main.onClick();
  }
  assert.equal(render({ scheduling: true }).main.disabled, true);
  assert.equal(render({ ytVisibilityProblem: null, ttValidationError: "Daily limit" }).main.disabled, true);
  const ready = render({ ytVisibilityProblem: null });
  assert.equal(ready.main.disabled, false);
  ready.main.onClick();
  assert.deepEqual(clicks, ["yt-visibility", "tt-visibility", "tt-consent", "tt-rights", false]);
});

test("a selected file hides URL and cloud import until removed, and a plan only disables import", () => {
  const render = (file, planBlocked) => section("{!file && (\n              <>", "            <details className=", {
    file, planBlocked, accessToken: "test", CLOUD_IMPORT_SOURCE_COUNT: 1, LinkSimple: () => null,
    CloudImportButtons: () => "Cloud import", setCloudImport() {},
  });
  assert.equal(render({}, false), "");
  assert.match(render(null, false), /Import from URL[^]*Cloud import/);
  assert.match(render(null, true), /<button disabled=""[^>]*disabled:opacity-50 disabled:pointer-events-none/);
});

test("plan prompts reflect eligibility, team role and failed payments", () => {
  const { TRIAL_DAYS } = loadTs("src/lib/plans.ts");
  const render = (over) => section("{planActive === false && planPastDue", "{/* Upload Step */}", {
    teamLoading: false, planActive: false, planPastDue: false, role: "owner", canStartTrial: true,
    TRIAL_DAYS, Link: "a", step: "upload", settingsLink: (tab) => ({ href: `/settings?tab=${tab}` }), openingPortal: false, openBillingPortal() {}, ...over,
  });
  assert.match(page, /setCanStartTrial\(trialAvailable\(json\) === true\)/);
  assert.ok(render({}).includes(`Start your ${TRIAL_DAYS}-day free trial to upload and post.`));
  assert.match(render({}), /A card is required, and you pay nothing today\.[^]*Start free trial/);
  assert.match(render({ canStartTrial: false }), /Choose a plan to upload and post\.[^]*See plans/);
  assert.doesNotMatch(render({ canStartTrial: false }), /free trial/);
  assert.match(render({ role: "member" }), /Ask your team owner/);
  assert.doesNotMatch(render({ role: "member" }), /tab=subscription/);
  assert.match(render({ planPastDue: true }), /amber[^]*Update card/);
  assert.equal(render({ planActive: true }), "");
});

test("file limits show each known platform and the smaller Instagram Story limit", () => {
  const limits = loadTs("src/lib/mediaLimits.ts");
  const { platformName } = loadTs("src/lib/postingRules.ts");
  const html = section("<details className=", "\n          </div>\n        )}", { ...limits, platformName, CaretDown: () => null });
  assert.match(html, /<summary[^>]*>File size limits/);
  for (const [key, limit] of Object.entries(limits.PLATFORM_SIZE_LIMITS)) {
    const name = platformName(key) + (key === "instagram" ? " Reels" : "");
    assert.ok(html.includes(`>${name}</dt><dd class="tabular-nums">${limit.label}</dd>`), name);
  }
  assert.ok(html.includes(`>Instagram Stories</dt><dd class="tabular-nums">${limits.INSTAGRAM_LIMITS.story.label}</dd>`));
  assert.doesNotMatch(page, /limits omitted/);
  assert.equal(page.match(/Publish now/g)?.length, 1);
  assert.match(page, /When: \{scheduleType === "now" \? "Now" : scheduleSummary\}/);
});

async function create(body) {
  const db = fakeSupabase({
    teams: [{ id: "t", plan_status: "active" }],
    uploads: [{ id: "up1", team_id: "t", user_id: "u", storage_deleted: false }],
    platform_accounts: [{ id: "a1", team_id: "t", user_id: "u", provider: body.provider ?? "youtube", refresh_token: "r" }],
    scheduled_posts: [],
  }, { columns: { uploads: UPLOAD_COLUMNS } });
  const route = loadTs("src/app/api/scheduled-posts/create/route.ts", { now: Date.parse("2026-12-26T12:00:00Z"), mocks: {
    "next/server": nextServer, "@/lib/supabaseAdmin": { supabaseAdmin: db.client }, "@/lib/teamAuth": teamAuthAs({ teamId: "t", userId: "u", role: "member" }),
  } });
  const res = await callRoute(route.POST, { method: "POST", url: "https://clipdash.test/api/scheduled-posts/create",
    body: { provider: "youtube", upload_id: "up1", platform_account_id: "a1", title: "T", scheduled_for: "2099-01-01T00:00:00Z", ...body } });
  return { ...res, saved: db.tables.scheduled_posts[0] };
}

test("the server refuses a YouTube post that says nobody chose, and keeps every other way in working", async () => {
  const refused = await create({ privacy_status: "" });
  assert.equal(refused.status, 400);
  assert.equal(refused.body.code, "choose_visibility");
  assert.equal(refused.saved, undefined);

  for (const v of ["public", "unlisted", "private"]) assert.equal((await create({ privacy_status: v })).saved.privacy_status, v);
  assert.equal((await create({})).saved.privacy_status, "private", "a caller that sends none, as before");
  // A draft keeps "not chosen", so it is asked for again when the draft is opened.
  assert.equal((await create({ privacy_status: "", status: "draft" })).saved.privacy_status, "");
  assert.equal((await create({ provider: "bluesky" })).status, 200);
});
