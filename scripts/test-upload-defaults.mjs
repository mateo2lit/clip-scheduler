// Run: node --test scripts/test-upload-defaults.mjs
// What the upload page fills in by itself: which account, when to post, and who can see a YouTube video.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { callRoute, loadTs, nextServer, root, teamAuthAs, UPLOAD_COLUMNS } from "./harness.mjs";
import { fakeSupabase } from "./fakeSupabase.mjs";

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

test("the picker asks until there is a choice, then says what it means", () => {
  const { YouTubeVisibility } = loadTs("src/components/uploads/YouTubeVisibility.tsx", { mocks: { "react/jsx-runtime": require("react/jsx-runtime") } });
  const render = (value) => require("react-dom/server").renderToStaticMarkup(require("react").createElement(YouTubeVisibility, { value, onChange() {} }));
  const open = render("");
  assert.match(open, /<option value="" disabled="" class="[^"]*" selected="">Choose one/);
  assert.match(open, /remember it for next time/);
  assert.match(open, /<label for="yt-visibility"/);
  assert.doesNotMatch(render("private"), /Choose one/);
  assert.match(render("private"), /Only you can watch it/);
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
