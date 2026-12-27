// Run: node --test scripts/test-worker-claim-approval.mjs
// At claim time the worker re-checks an API post that skipped approval: it publishes on its own only
// while the team is still enabled for the API, the platform is still `auto` for the team, the key
// that created it is still a live `auto` key, and the post's account is still one the key may use
// (connected by the key's user, inside its allow-list). Otherwise the row goes back to
// pending_approval and the person who connected the account is emailed. Website rows and
// approved rows are published exactly as before, and a database without the new columns still works.
// ?retryFailed=1 never re-publishes a failed post that skipped approval.
import test from "node:test";
import assert from "node:assert/strict";
import { loadWorker } from "./harness.mjs";
import { fakeSupabase } from "./fakeSupabase.mjs";

const ago = (h) => new Date(Date.now() - h * 3_600_000).toISOString();
const KEY = "00000000-0000-4000-8000-000000000091";
const post = (id, over = {}) => ({ id, user_id: "u", team_id: "t", upload_id: "up1", provider: "facebook", status: "scheduled",
  platform_account_id: "a1", title: "T", description: "", group_id: id, facebook_settings: null, privacy_status: "private",
  scheduled_for: ago(1), last_error: null, ig_container_created_at: null,
  source: "api", created_by_key_id: KEY, approved_at: null, approved_by: null, pending_since: null, needs_choices: [],
  approval_email_sent_at: null, ...over });
const liveKey = (over = {}) => ({ id: KEY, team_id: "t", user_id: "u", name: "Agent key", mode: "auto", revoked_at: null, expires_at: null, allowed_account_ids: null, ...over });

function db(posts, { keys = [liveKey()], accounts } = {}) {
  return fakeSupabase({
    scheduled_posts: posts,
    uploads: [{ id: "up1", team_id: "t", bucket: "clips", file_path: "t/x.mp4", file_size: 10, render_status: null, storage_deleted: false }],
    platform_accounts: accounts ?? [
      { id: "a1", provider: "facebook", team_id: "t", user_id: "u", refresh_token: "r", access_token: "a", expiry: "2099-01-01T00:00:00Z", profile_name: "Page", label: null, page_id: "pg", page_access_token: "pt" },
      { id: "b1", provider: "bluesky", team_id: "t", user_id: "u", refresh_token: "r", access_token: "a", expiry: null, profile_name: "Sky", label: null },
    ],
    api_keys: keys,
    notification_preferences: [], teams: [{ id: "t", owner_id: "u" }], ai_clip_audio_chunks: [],
    // The approval email goes only to current members of the row's team.
    team_members: [{ team_id: "t", user_id: "u", role: "owner" }, { team_id: "t", user_id: "v", role: "member" }],
  }, { users: { u: { id: "u", email: "owner@example.test" }, v: { id: "v", email: "mate@example.test" } } });
}

async function runWorker(d, { query = "", env = {} } = {}) {
  const facebook = [];
  const upload = { uploadSupabaseVideoToFacebook: async (a) => (facebook.push(a), { facebookVideoId: "fb-1" }) };
  const w = await loadWorker(d.client, { "@/lib/facebookUpload": upload }, { env });
  const res = await w.exports.GET(new Request(`https://clipdash.test/api/worker/run-scheduled?token=s${query}`));
  return { calls: { ...w.calls, facebook }, body: await res.json() };
}

/** Facebook answers in the run that claims the post. */
const SENT = "posted";
const row = (d, id) => d.tables.scheduled_posts.find((r) => r.id === id);
const ACCESS = { API_ACCESS_TEAM_IDS: "t" };
const FACEBOOK_AUTO = { ...ACCESS, API_PUBLISH_MODE: "facebook=auto" };

function assertHeld(d, id, calls) {
  const r = row(d, id);
  assert.equal(r.status, "pending_approval");
  assert.ok(r.pending_since && Math.abs(Date.parse(r.pending_since) - Date.now()) < 60_000, "pending_since is now");
  assert.equal(r.approved_at, null);
  assert.deepEqual([...r.needs_choices], r.provider === "youtube" ? ["made_for_kids"] : [], "needs are recomputed");
  assert.equal(calls.facebook.length, 0);
  assert.equal(calls.approvalEmails.length, 1, "the approver is emailed");
  assert.ok(r.approval_email_sent_at, "the email claim stamped the row");
}

test("an auto Bluesky post whose platform was switched to approval is held for approval, not published", async () => {
  const d = db([post("p1", { provider: "bluesky", platform_account_id: "b1", privacy_status: null })]);
  const { calls, body } = await runWorker(d, { env: { ...ACCESS, API_PUBLISH_MODE: "bluesky=approval" } });
  assertHeld(d, "p1", calls);
  assert.deepEqual([body.results[0].skipped, body.results[0].reason], [true, "pending_approval"]);
  assert.equal(calls.bluesky.length, 0);
});

test("a post whose key was revoked, expired, turned to prepare, or deleted is held for approval", async () => {
  for (const keys of [[liveKey({ revoked_at: ago(2) })], [liveKey({ expires_at: ago(1) })], [liveKey({ expires_at: "not a date" })], [liveKey({ mode: "prepare" })], []]) {
    const d = db([post("p1")], { keys });
    const { calls } = await runWorker(d, { env: FACEBOOK_AUTO });
    assertHeld(d, "p1", calls);
  }
  // A key from another team does not count.
  const d = db([post("p1")], { keys: [liveKey({ team_id: "other" })] });
  assertHeld(d, "p1", (await runWorker(d, { env: FACEBOOK_AUTO })).calls);
});

test("a post that can still skip approval is published", async () => {
  const d = db([post("p1")], { keys: [liveKey({ expires_at: new Date(Date.now() + 86_400_000).toISOString() })] });
  const { calls } = await runWorker(d, { env: FACEBOOK_AUTO });
  assert.equal(row(d, "p1").status, SENT);
  assert.equal(calls.facebook.length, 1);
  assert.equal(calls.approvalEmails.length, 0);
});

test("a post whose team is no longer enabled for the API is held for approval", async () => {
  for (const access of [undefined, "", "other-team"]) {
    const d = db([post("p1")]);
    const env = { API_PUBLISH_MODE: "facebook=auto", ...(access === undefined ? {} : { API_ACCESS_TEAM_IDS: access }) };
    assertHeld(d, "p1", (await runWorker(d, { env })).calls);
  }
});

test("a post on an account outside the key's allow-list, or no longer its user's, is held for approval", async () => {
  for (const allowed of [["b1"], []]) {
    const d = db([post("p1")], { keys: [liveKey({ allowed_account_ids: allowed })] });
    assertHeld(d, "p1", (await runWorker(d, { env: FACEBOOK_AUTO })).calls);
  }
  // The account was reconnected by a teammate: the key's user no longer connects it. The email goes
  // to the person who connects it now.
  const moved = db([post("p1")], { accounts: [
    { id: "a1", provider: "facebook", team_id: "t", user_id: "v", refresh_token: "r", access_token: "a", expiry: "2099-01-01T00:00:00Z", profile_name: "Page", label: null, page_id: "pg", page_access_token: "pt" },
  ] });
  const { calls } = await runWorker(moved, { env: FACEBOOK_AUTO });
  assertHeld(moved, "p1", calls);
  assert.equal(calls.approvalEmails[0][0], "mate@example.test");
  // No account on the row at all (it was disconnected): never published on its own.
  const none = db([post("p1", { platform_account_id: null })]);
  const r = await runWorker(none, { env: FACEBOOK_AUTO });
  assert.equal(row(none, "p1").status, "pending_approval");
  assert.equal(r.calls.facebook.length, 0);
});

test("a post on an account inside the key's allow-list is published", async () => {
  const d = db([post("p1")], { keys: [liveKey({ allowed_account_ids: ["b1", "a1"] })] });
  const { calls } = await runWorker(d, { env: FACEBOOK_AUTO });
  assert.equal(row(d, "p1").status, SENT);
  assert.equal(calls.facebook.length, 1);
});

test("the approval email after the claim goes to the person who connected the account, not the row's user", async () => {
  const d = db([post("p1", { user_id: "v" })], { keys: [liveKey({ mode: "prepare" })] });
  const { calls } = await runWorker(d, { env: FACEBOOK_AUTO });
  assertHeld(d, "p1", calls);
  assert.equal(calls.approvalEmails[0][0], "owner@example.test");
});

test("website rows and approved rows are published as before, with no key lookup", async () => {
  for (const over of [{ source: "web", created_by_key_id: null }, { approved_at: ago(2), approved_by: "u" }]) {
    // YouTube is off for the API here: only an API row that skipped approval would be held.
    const d = db([post("p1", over)], { keys: [] });
    const { calls } = await runWorker(d);
    assert.equal(row(d, "p1").status, SENT, JSON.stringify(over));
    assert.equal(calls.facebook.length, 1);
    assert.equal(calls.approvalEmails.length, 0);
    assert.equal(d.calls.filter((q) => q.table === "api_keys").length, 0, "no key lookup");
  }
});

test("a database without the new columns: a row with no source is a website row", async () => {
  const legacy = post("p1");
  for (const k of ["source", "created_by_key_id", "approved_at", "approved_by", "pending_since", "needs_choices", "approval_email_sent_at"]) delete legacy[k];
  const d = db([legacy], { keys: [] });
  const { calls } = await runWorker(d);
  assert.equal(row(d, "p1").status, SENT);
  assert.equal(calls.facebook.length, 1);
});

test("?retryFailed=1 leaves a failed post that skipped approval failed, with its error; other failed posts are retried", async () => {
  const claimedAt = ago(3);
  const d = db([
    post("api", { status: "failed", last_error: "Quota exceeded", ig_container_created_at: claimedAt, ig_container_id: "their-id" }),
    post("web", { status: "failed", last_error: "Quota exceeded", source: "web", created_by_key_id: null }),
  ]);
  const { calls, body } = await runWorker(d, { query: "&retryFailed=1", env: FACEBOOK_AUTO });
  const api = row(d, "api");
  assert.deepEqual([api.status, api.last_error], ["failed", "Quota exceeded"]);
  assert.equal(api.ig_container_id, "their-id", "a later Retry can still check on the upload instead of sending it twice");
  assert.equal(api.ig_container_created_at, claimedAt, "the claim's stamp is undone");
  assert.equal(body.results.find((r) => r.id === "api").reason, "left_failed");
  assert.equal(row(d, "web").status, SENT);
  assert.equal(calls.facebook.length, 1, "only the website row went out");
  assert.equal(calls.approvalEmails.length, 0);
});

test("the worker's due query has no source filter (the decision is made after the claim)", async () => {
  const fs = await import("node:fs");
  const src = fs.readFileSync(new URL("../src/app/api/worker/run-scheduled/route.ts", import.meta.url), "utf8");
  assert.doesNotMatch(src, /\.(eq|neq|or|is|in)\(\s*["'`](source|approved_at)/);
  assert.doesNotMatch(src, /NOT_SKIPPED_APPROVAL_FILTER/);
});

test("a YouTube post can never skip approval, whatever the environment says", async () => {
  const d = db([post("p1", { provider: "youtube", platform_account_id: "y1", youtube_settings: {}, needs_choices: [] })], { accounts: [
    { id: "y1", provider: "youtube", team_id: "t", user_id: "u", refresh_token: "r", access_token: "a", expiry: "2099-01-01T00:00:00Z", profile_name: "YT", label: null },
  ] });
  const { calls } = await runWorker(d, { env: { ...ACCESS, API_PUBLISH_MODE: "youtube=auto" } });
  assert.equal(row(d, "p1").status, "pending_approval");
  assert.deepEqual([...row(d, "p1").needs_choices], ["made_for_kids"], "needs are recomputed");
  assert.equal(calls.youtube.length, 0);
});
