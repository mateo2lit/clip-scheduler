// Run: node --test scripts/test-upload-page-targets.mjs
// Upload page: which posts are created, which file they use, and when they may go out.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import ts from "typescript";
import { RegistrationRefused, storageFileName, waitForUploadSession } from "../src/lib/browserUpload.ts";
import { loadTs, root } from "./harness.mjs";

const rules = loadTs("src/lib/uploadPageRules.ts");
const page = fs.readFileSync(path.join(root, "src/app/uploads/page.tsx"), "utf8").replace(/\r\n/g, "\n");
const plain = (v) => JSON.parse(JSON.stringify(v));

test("one post per platform and account, whatever repeats the selection holds", () => {
  const accounts = { youtube: ["A", "B", "A"], tiktok: ["T"], x: [] };
  const targets = rules.postTargets(["youtube", "youtube", "tiktok", "x"], (p) => accounts[p]);
  assert.deepEqual(plain(targets), [
    { platform: "youtube", accountId: "A" },
    { platform: "youtube", accountId: "B" },
    { platform: "tiktok", accountId: "T" },
    { platform: "x", accountId: null },
  ]);
});

test("a dropped connection stops nothing else, and the next try sends only what is missing", async () => {
  const targets = rules.postTargets(["youtube", "tiktok", "x"], () => ["1"]);
  const done = new Set();
  const sent = [];
  const first = await rules.createMissingPosts(targets, done, async (t) => {
    sent.push(t.platform);
    if (t.platform === "tiktok") throw new TypeError("Failed to fetch");
    return t.platform === "x" ? "refused" : null;
  });
  assert.equal(first.connectionLost, true);
  assert.deepEqual(plain(first.failures.map((f) => f.target.platform)), ["tiktok", "x"]);
  assert.equal(first.failures[0].error, rules.CONNECTION_LOST_MESSAGE);

  sent.length = 0;
  const second = await rules.createMissingPosts(targets, done, async (t) => { sent.push(t.platform); return null; });
  assert.deepEqual(sent, ["tiktok", "x"]);
  assert.equal(second.connectionLost, false);
  assert.equal(second.failures.length, 0);
});

test("after a partial failure only the failed platforms and accounts stay selected", () => {
  const left = rules.selectionAfterFailure([
    { platform: "youtube", accountId: "B" },
    { platform: "x", accountId: null },
  ]);
  assert.deepEqual(plain(left), { platforms: ["youtube", "x"], accountIds: { youtube: ["B"] } });
});

test("overlays go on the converted video, and a burn of another video is never posted", () => {
  const base = { uploadId: "u", verticalEnabled: false, verticalUploadId: null, burnStatus: "idle", burnUploadId: null, burnSourceId: null };
  assert.equal(rules.uploadIdToPost(base), "u");
  assert.equal(rules.workingUploadId({ ...base, verticalEnabled: true, verticalUploadId: "v" }), "v");
  assert.equal(rules.uploadIdToPost({ ...base, verticalEnabled: true, verticalUploadId: "v" }), "v");
  assert.equal(rules.uploadIdToPost({ ...base, burnStatus: "done", burnUploadId: "b", burnSourceId: "u" }), "b");
  assert.equal(rules.uploadIdToPost({ ...base, burnStatus: "done", burnUploadId: "b", burnSourceId: "older" }), "u");
  assert.equal(
    rules.uploadIdToPost({ ...base, verticalEnabled: true, verticalUploadId: "v", burnStatus: "done", burnUploadId: "b", burnSourceId: "v" }),
    "b"
  );
});

test("the AI tools look at the version of the video that gets posted", () => {
  const source = (v, hasFile) => plain(rules.stillsSource({ uploadId: v.uploadId, postedId: rules.uploadIdToPost(v), hasFile }));
  const base = { uploadId: "u", verticalEnabled: false, verticalUploadId: null, burnStatus: "idle", burnUploadId: null, burnSourceId: null };
  const vertical = { ...base, verticalEnabled: true, verticalUploadId: "v" };
  const burned = { ...vertical, burnStatus: "done", burnUploadId: "b", burnSourceId: "v" };

  // Unedited: the chosen file, before and after its upload finishes, with the same stills.
  assert.deepEqual(source({ ...base, uploadId: null }, true), { key: "file", from: ["file"] });
  assert.deepEqual(source(base, true), { key: "file", from: ["file"] });
  // A draft or an imported video has no file.
  assert.deepEqual(source(base, false), { key: "upload:u", from: ["upload", "preview"] });
  assert.deepEqual(source({ ...base, uploadId: null }, false), { key: "upload:", from: ["preview"] });

  for (const hasFile of [true, false]) {
    // Edited: only the edited upload, never the original file or a preview of another version.
    assert.deepEqual(source(vertical, hasFile), { key: "upload:v", from: ["upload"] });
    assert.deepEqual(source(burned, hasFile), { key: "upload:b", from: ["upload"] });
    // Redoing the overlay, or turning 9:16 off, goes back a version.
    assert.deepEqual(source({ ...burned, burnStatus: "pending", burnUploadId: null }, hasFile), source(vertical, hasFile));
    assert.deepEqual(source({ ...vertical, verticalEnabled: false }, hasFile), source(base, hasFile));
  }
});

test("a failed conversion doesn't hold up the post, and the original goes out", () => {
  assert.equal(rules.conversionRunning(true, "pending"), true);
  assert.equal(rules.conversionRunning(true, "processing"), true);
  assert.equal(rules.conversionRunning(true, "failed"), false);
  assert.equal(rules.conversionRunning(true, "done"), false);
  assert.equal(rules.workingUploadId({ uploadId: "u", verticalEnabled: true, verticalUploadId: null }), "u");
});

test("only frames captured by the page count as automatic thumbnails", () => {
  assert.equal(rules.isAutoThumbnailPath("team/thumbnails/1700000000000-auto.jpg"), true);
  assert.equal(rules.isAutoThumbnailPath("team/thumbnails/1700000000000-custom-auto.jpg"), false);
  assert.equal(rules.isAutoThumbnailPath(null), false);
});

test("times more than a minute in the past are blocked", () => {
  const now = new Date("2026-12-25T10:00:30").getTime();
  assert.equal(rules.isPastLocalTime("2026-12-25T10:00", now), false);
  assert.equal(rules.isPastLocalTime("2026-12-25T09:45", now), true);
  assert.equal(rules.isPastLocalTime("2026-12-26T09:45", now), false);
});

test("the page uses these rules", () => {
  assert.match(page, /setSelectedPlatforms\(uniqueValues\(draftPosts\.map/);
  assert.match(page, /const targets = postTargets\(platformsToSchedule, accountsFor\)/);
  assert.match(page, /createMissingPosts\(targets, attempt\.done, createPost\)/);
  assert.match(page, /const postedUploadId = uploadIdToPost\(\{/);
  assert.match(page, /body\.upload_id = postedUploadId;/);
  assert.match(page, /stillsSource\(\{ uploadId: lastUploadId, postedId: postedUploadId, hasFile: file !== null \}\)/);
  assert.match(page, /uploadId=\{workingUploadId\(/);
  assert.match(page, /if \(!isTextPost && conversionRunning\(verticalEnabled, conversionStatus\)\)/);
  assert.match(page, /isPastLocalTime\(scheduledForLocal, Date\.now\(\)\)/);
  assert.match(page, /if \(!isTextPost && thumbnail && uploadedThumbnail\.current !== thumbnail\)/);
});

test("every way to move on to another video clears the previous one's results", () => {
  const fn = (name) => page.split(`function ${name}(`)[1].split("\n  }\n")[0];
  for (const setter of [
    "setLastUploadId(null)", "setRenderJobId(null)", "setLastThumbnailPath(null)", "setThumbnail(null)",
    "setVerticalUploadId(null)", "setConversionJobId(null)", 'setConversionStatus("idle")',
    "setBurnJobId(null)", 'setBurnStatus("idle")', "setBurnUploadId(null)", "setBurnSourceId(null)",
    "scheduleAttempt.current = null",
  ]) assert.ok(fn("clearVideoState").includes(setter), setter);
  assert.ok(fn("clearFileAndPreview").includes("clearVideoState()"));
  assert.ok(fn("resetUpload").includes("clearFileAndPreview()"));
  assert.ok(fn("doUpload").includes("clearVideoState()"));
  assert.match(page, /onImported=\{async [^]*?clearFileAndPreview\(\);\n\s*setLastUploadId\(uploadId\)/);
});

test("a clip title from the address bar is used as it is, so a % in it is fine", () => {
  assert.equal(new URLSearchParams(new URLSearchParams({ title: "Why 90% of streamers quit" }).toString()).get("title"), "Why 90% of streamers quit");
  assert.match(page, /if \(preloadTitle\) setTitle\(preloadTitle\);/);
  assert.doesNotMatch(page, /decodeURIComponent\(preloadTitle\)/);
});

// Run the page's submit handler with a local stand-in for the create route.
const handler = page.slice(page.indexOf("async function handleSchedule("), page.indexOf("async function handleSelectQueue("));
const checks = page.slice(page.indexOf("const { preview: platformAccounts"), page.indexOf("const enabledPlatforms ="));
const compiled = ts.transpileModule(checks + handler, {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext },
}).outputText;
const defaults = loadTs("src/lib/uploadDefaults.ts");
const { attachDraftBase } = loadTs("src/lib/draftTexts.ts");
const { withHashtags } = loadTs("src/lib/captionText.ts");
const { platformName } = loadTs("src/lib/postingRules.ts");
const { isOneAccountPerPost } = loadTs("src/lib/accountLimits.ts");

function composer(over = {}, failure = null) {
  const requests = [], alerts = [], location = { href: "/uploads" };
  const scope = {
    ...rules, ...defaults, attachDraftBase, withHashtags, platformName, isOneAccountPerPost,
    postMode: "video", userId: "me", scheduling: false, checkingPlan: false, planActive: true,
    selectedPlatforms: ["youtube"], selectedAccountIds: {}, connectedAccounts: {},
    title: "Title", description: "My caption", hashtags: ["tag"], platformTitleOverrides: {}, platformDescOverrides: {},
    textPostBody: "My text", linkPreview: null, TEXT_POST_PLATFORMS: new Set(["facebook"]),
    lastUploadId: "video", postedUploadId: "video", lastThumbnailPath: null, thumbnail: null, autoThumb: null,
    ytVisibility: "", ytVisibilityProblem: "Choose visibility", ytIsShort: false, ytCategory: "gaming",
    ytNotifySubscribers: true, ytAllowEmbedding: true, ytMadeForKids: false, ytPublicStats: true,
    aiGenerated: false, ytPaidPromotion: false, ytTags: "", ytLanguage: "", ytLicense: "youtube", ytRecordingDate: "", ytPlaylistId: "",
    captionProblem: null, pinBoardProblem: null, verticalEnabled: false, conversionStatus: "idle", burnJobId: null,
    scheduleType: "now", scheduleAttempt: { current: null }, draftEditGroupId: null,
    window: { location }, document: { getElementById: () => null }, console: { error() {} },
    setScheduling() {}, setConnectedAccounts() {}, alert: (msg) => alerts.push(msg),
    supabase: { auth: { getSession: async () => ({ data: { session: { access_token: "mock" } } }) } },
    fetch: async (url, { body }) => {
      requests.push({ url, body: JSON.parse(body) });
      return Response.json(failure ?? { scheduledPost: { id: "post" } }, { status: failure ? 400 : 200 });
    },
    ...over,
  };
  scope.platformAccountsList = scope.connectedAccounts ?? {};
  const submit = new Function(...Object.keys(scope), `${compiled}\nreturn handleSchedule;`)(...Object.values(scope));
  return { submit, requests, alerts, location };
}

test("an inactive plan or one missing connection stops the whole post before submission", async () => {
  for (const options of [
    { planActive: false, connectedAccounts: null },
    { checkingPlan: true, connectedAccounts: null },
    { selectedPlatforms: ["youtube", "instagram"], connectedAccounts: { youtube: [{ id: "a" }] }, selectedAccountIds: { youtube: ["a"] } },
    { connectedAccounts: { youtube: [{ id: "a" }, { id: "b" }] } },
  ]) {
    const editor = composer({ ...options, ytVisibility: "public", ytVisibilityProblem: null });
    await editor.submit();
    assert.deepEqual(editor.requests, []);
    assert.deepEqual(editor.alerts, []);
    assert.equal(editor.location.href, "/uploads");
  }
});

test("save and connect keeps the video and draft text, even with no account or visibility", async () => {
  const editor = composer({ selectedAccountIds: { youtube: ["removed"] } });
  await editor.submit(true, true);
  assert.deepEqual(editor.alerts, []);
  assert.equal(editor.requests.length, 1);
  const { body } = editor.requests[0];
  assert.equal(body.status, "draft");
  assert.equal(body.platform_account_id, null);
  assert.equal(body.upload_id, "video");
  assert.equal(body.privacy_status, "");
  assert.deepEqual(body.youtube_settings.draft_base, { title: "Title", description: "My caption", hashtags: ["tag"] });
  assert.equal(editor.location.href, "/settings?tab=connected");
});

test("the submit handler checks both audiences before any post and still allows a TikTok draft", async () => {
  const focused = [];
  const state = {
    selectedPlatforms: ["tiktok", "youtube"], selectedAccountIds: { tiktok: ["tt"], youtube: ["yt"] },
    connectedAccounts: { tiktok: [{ id: "tt" }], youtube: [{ id: "yt" }] }, focusPostField: (id) => focused.push(id),
    ttValidationError: "Confirm your content rights to continue", ttProblem: { action: { target: "tt-rights" } },
  };
  for (const over of [{}, { ytVisibilityProblem: null }, { ytVisibilityProblem: null, ttProblem: { message: "Cannot post" } }]) {
    const editor = composer({ ...state, ...over });
    await editor.submit();
    assert.deepEqual(editor.requests, []);
  }
  assert.deepEqual(focused, ["yt-visibility", "tt-rights"]);
  const draft = composer({
    ...state, selectedPlatforms: ["tiktok"], ttPrivacyLevel: "", ttCreatorInfoMap: {}, ttAllowComments: false,
    ttAllowDuet: false, ttAllowStitch: false, ttBrandOrganic: false, ttBrandContent: false,
    ttCoverSeconds: "", videoDuration: 10, secondsToMs() {},
  });
  await draft.submit(true);
  assert.deepEqual(draft.alerts, []);
  assert.equal(draft.requests[0].body.status, "draft");
  assert.equal(draft.requests[0].body.tiktok_settings.privacy_level, "");
});

test("plain draft saves keep their destination and a failed save never leaves for Settings", async () => {
  const text = composer({ postMode: "text", selectedPlatforms: ["facebook"] });
  await text.submit(true);
  assert.equal(text.requests[0].body.text_post_content.body, "My text");
  assert.equal(text.location.href, "/drafts");
  const refused = composer({}, { error: "Could not save." });
  await refused.submit(true, true);
  assert.deepEqual(refused.alerts, ["YouTube: Could not save."]);
  assert.equal(refused.location.href, "/uploads");
});

test("an unreadable account list defers to the server and a disconnect gives one useful message", async () => {
  const editor = composer({ connectedAccounts: null, ytVisibility: "private", ytVisibilityProblem: null },
    { code: "account_not_connected", error: "YouTube isn't connected. Connect it in Settings, then schedule this post again." });
  await editor.submit();
  assert.equal(editor.requests[0].body.publish_now, true);
  assert.deepEqual(editor.alerts, ["Connect YouTube to publish this post."]);
});

test("Change clears video state without clearing the editor or replacing its title on upload or import", () => {
  const change = page.split("function resetUpload()")[1].split("\n  }\n")[0];
  assert.match(change, /changingVideo\.current = true/);
  assert.doesNotMatch(change, /set(Title|Description|Hashtags|PlatformTitleOverrides|PlatformDescOverrides|DraftEditGroupId|YtVisibility|PinBoardChoices|YtTags)\(/);
  assert.match(page, /if \(!changingVideo\.current\) \{\s*autoTitle\.current = uploadTitle\(file.name\)/);
  assert.match(page, /if \(!changingVideo\.current\) \{\s*setTitle\(importedTitle\)/);
});

const uploadCode = ts.transpileModule(
  page.slice(page.indexOf("  async function doUpload("),page.indexOf("  async function handleSchedule(")),
  { compilerOptions: { target:ts.ScriptTarget.ES2022 } },
).outputText;

function videoUpload(over={}) {
  const attempts = [], sent = [], checks = [], alerts = [], saved = [];
  const scope = {
    completedUpload:null, uploadAbort:{current:null}, changingVideo:{current:false}, autoTitle:{current:null},
    file:new File(["test"],"video.mp4"), teamId:"t", userId:"u", planBlocked:false, uploading:false,
    process:{env:{}}, BUCKET:"clips", autoThumb:null, console:{error(){}},
    crypto:{randomUUID:()=>"stable-id"}, RegistrationRefused, storageFileName, waitForUploadSession,
    setTimeout: fn => fn(), alert: message => alerts.push(message),
    clearVideoState(){}, setUploading(){}, setUploadProgress(){}, setReconnecting(){}, track(){},
    setTitle(){}, setStep(){}, setUploadFileSize(){}, uploadTitle: name => name,
    setLastUploadId: id => saved.push(id), setPendingUpload: row => {scope.completedUpload = row;},
    supabase:{auth:{getSession: async()=>({data:{session:{user:{id:"u"},access_token:"test"}}})}},
    uploadRefusal: async size => { checks.push(size); return null; },
    uploadWithProgress: async request => { sent.push(request.path); },
    registerCompletedUpload: async receipt => {
      attempts.push([receipt.path,receipt.registrationId]);
      if(attempts.length===1) throw new Error("Service unavailable");
      return receipt.registrationId;
    },
    ...over,
  };
  const run = () => new Function(...Object.keys(scope), uploadCode+"\nreturn doUpload();")(...Object.values(scope));
  return {scope,run,attempts,sent,checks,alerts,saved};
}

test("the composer finishes a saved transfer after an interruption without another upload or precheck",async()=>{
  const v = videoUpload();
  await v.run();
  assert.deepEqual(v.alerts,["Service unavailable"]);
  assert.equal(v.scope.completedUpload.id,"stable-id");
  await v.run();
  assert.equal(v.checks.length,1);
  assert.equal(v.sent.length,1);
  assert.deepEqual(v.attempts,[[v.sent[0],"stable-id"],[v.sent[0],"stable-id"]]);
  assert.deepEqual(v.saved,["stable-id"]);
  assert.equal(v.scope.completedUpload,null);
});

test("the composer cancels during its first session lookup",async()=>{
  const v = videoUpload({ supabase:{auth:{getSession:()=>new Promise(()=>{})}} });
  const pending = v.run();
  v.scope.uploadAbort.current.abort();
  await pending;
  assert.equal(v.scope.uploadAbort.current,null);
  assert.deepEqual([v.checks,v.sent,v.attempts,v.alerts],[[],[],[],[]]);
});

test("the composer drops a rejected registration when storage refuses the video",async()=>{
  const v = videoUpload({registerCompletedUpload:async()=>{throw new RegistrationRefused("plan limit");}});
  await v.run();
  assert.equal(v.scope.completedUpload,null);
  assert.deepEqual(v.alerts,["plan limit"]);
});
