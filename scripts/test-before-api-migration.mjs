// Run: node --test scripts/test-before-api-migration.mjs
// supabase/migrations/20261209_api_v1.sql is run by hand, after or before the code goes live. Until
// it has run, its tables and columns do not exist: a query that names one fails as a whole. Every
// path the website and the workers already had must keep working then. Here the database really
// refuses the new names, in reads, filters, inserts and updates.
// (Both website retries have their own tests in test-pending-approval-writes.mjs, account deletion
// in test-account-deletion.mjs, and rows without the new columns in the worker in
// test-worker-claim-approval.mjs.)
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { loadTs, loadWorker, callRoute, nextServer, teamAuthAs, root } from "./harness.mjs";
import { fakeSupabase } from "./fakeSupabase.mjs";
import { NOW, HOUR, iso, id, T, U, A, UP, seedWorkspace, plain } from "./apiFixtures.mjs";

const NEW_TABLES = ["api_keys", "upload_tickets", "api_rate_counters", "api_idempotency", "api_audit_log"];
const POST_COLUMNS = ["id", "group_id", "team_id", "user_id", "upload_id", "provider", "platform_account_id", "status", "title", "description",
  "privacy_status", "scheduled_for", "posted_at", "last_error", "platform_post_id", "platform_media_id", "created_at", "thumbnail_path", "ig_container_id",
  "ig_container_created_at", "post_type", "text_post_content", "youtube_settings", "tiktok_settings", "instagram_settings", "facebook_settings",
  "linkedin_settings", "bluesky_settings", "x_settings", "pinterest_settings"];
const NEW_POST_COLUMNS = ["pending_since", "source", "created_by_key_id", "created_by_client_id", "approved_at", "approved_by", "needs_choices", "approval_email_sent_at"];
const UPLOAD_COLUMNS = ["id", "user_id", "team_id", "bucket", "file_path", "file_size", "storage_deleted", "created_at", "render_status", "render_job_id", "render_started_at"];
const PREF_COLUMNS = ["id", "user_id", "team_id", "notify_post_success", "notify_post_failed", "notify_reconnect", "created_at", "updated_at"];

const only = (columns) => (row) => Object.fromEntries(Object.entries(row).filter(([k]) => columns.includes(k)));
const P = id(5001), G = id(5002);
const post = (over = {}) => ({ id: P, group_id: G, team_id: T.team, user_id: U.me, upload_id: UP.ready, provider: "bluesky", platform_account_id: A.bsky,
  status: "scheduled", title: "", description: "old", privacy_status: "private", scheduled_for: iso(NOW + HOUR), last_error: null, ig_container_id: null, ig_container_created_at: null, created_at: iso(NOW - HOUR), ...over });

/** The database as it is before the migration. `refused` lists every new name a query asked for. */
function oldDb(extra = {}, now = NOW) {
  const seed = seedWorkspace({ system_alerts: [], ai_clip_audio_chunks: [], ...extra });
  for (const t of NEW_TABLES) delete seed[t];
  seed.uploads = seed.uploads.map(only(UPLOAD_COLUMNS));
  const db = fakeSupabase(seed, {
    now, columns: { scheduled_posts: POST_COLUMNS, uploads: UPLOAD_COLUMNS, notification_preferences: PREF_COLUMNS },
    users: { [U.me]: { id: U.me, email: "owner@example.test" } },
  });
  const refused = [];
  const missing = (table) => new Proxy({}, { get: (_, p) => (p === "then"
    ? (resolve) => resolve({ data: null, count: null, error: { code: "PGRST205", message: `Could not find the table 'public.${table}' in the schema cache` } })
    : () => missing(table)) });
  const client = { ...db.client, from: (table) => {
    if (!NEW_TABLES.includes(table)) return db.client.from(table);
    refused.push(table);
    return missing(table);
  } };
  return { ...db, client, refused, post: (pid = P) => db.tables.scheduled_posts.find((r) => r.id === pid) };
}
const mocks = (db, extra = {}) => ({ "next/server": nextServer, "@/lib/supabaseAdmin": { supabaseAdmin: db.client },
  "@/lib/teamAuth": teamAuthAs({ userId: U.me, teamId: T.team, role: "owner" }), "@/lib/platformRevoke": { revokeAccounts: async () => {} }, resend: { Resend: class {} }, ...extra });
const route = (file, db, opts = {}) => loadTs(`src/app/api/${file}/route.ts`, { mocks: mocks(db, opts.mocks), env: opts.env ?? {}, now: NOW });

test("the stand-in really refuses the new names (so the tests below prove something)", async () => {
  const db = oldDb({ scheduled_posts: [post()] });
  for (const column of NEW_POST_COLUMNS) assert.equal((await db.client.from("scheduled_posts").select(`id, ${column}`)).error?.code, "42703", column);
  assert.ok((await db.client.from("scheduled_posts").update({ pending_since: iso(NOW) }).eq("id", P)).error);
  assert.ok((await db.client.from("scheduled_posts").insert([{ ...post(), id: id(5009), source: "web" }]).select()).error);
  assert.ok((await db.client.from("api_keys").select("id").eq("id", P)).error);
});

test("website: schedule, edit, move and cancel a post", async () => {
  const db = oldDb();
  const created = await callRoute(route("scheduled-posts/create", db).POST, { method: "POST", body: { upload_id: UP.ready, provider: "bluesky", platform_account_id: A.bsky, title: "T", description: "D", scheduled_for: iso(NOW + HOUR), group_id: G } });
  assert.equal(created.status, 200, JSON.stringify(created.body));
  const pid = created.body.scheduledPost.id;
  const params = { id: pid };
  assert.equal((await callRoute(route("scheduled-posts/[id]", db).PATCH, { method: "PATCH", params, body: { description: "New" } })).status, 200);
  assert.equal(db.post(pid).description, "New");
  const moved = await callRoute(route("scheduled-posts/reschedule", db).PATCH, { method: "PATCH", body: { groupId: G, scheduledFor: iso(NOW + 2 * HOUR) } });
  assert.equal(moved.status, 200, JSON.stringify(moved.body));
  assert.equal((await callRoute(route("scheduled-posts/[id]", db).DELETE, { method: "DELETE", params })).status, 200);
  assert.equal(db.tables.scheduled_posts.length, 0);
});

test("the posting worker publishes a due post, and retries failed ones when asked", async () => {
  const t = Date.now();
  for (const [query, row] of [["", {}], ["&retryFailed=1", { status: "failed", last_error: "boom" }]]) {
    const db = oldDb({ scheduled_posts: [post({ ...row, provider: "youtube", platform_account_id: A.yt, title: "T", scheduled_for: iso(t - HOUR) })] }, t);
    db.tables.platform_accounts.find((a) => a.id === A.yt).expiry = "2099-01-01T00:00:00Z";
    const w = await loadWorker(db.client);
    const body = await (await w.exports.GET(new Request(`https://clipdash.test/api/worker/run-scheduled?token=s${query}`))).json();
    assert.equal(w.calls.youtube.length, 1, JSON.stringify(body));
    assert.equal(db.post().status, "ig_processing");
    assert.deepEqual(db.refused, [], "no API table is read for a website post");
  }
});

test("the nightly job still answers ok and does its own cleanup; only the API's part reports that it could not run", async () => {
  const db = oldDb({ scheduled_posts: [post({ status: "posted", scheduled_for: iso(NOW - 8 * 24 * HOUR) })] });
  db.tables.platform_accounts = [];
  const r = route("worker/refresh-tokens", db, { env: { WORKER_SECRET: "s", NIGHTLY_FILE_CLEANUP: "on" }, mocks: {
    "@/lib/facebook": {}, "@/lib/instagram": {}, "@/lib/x": {}, "@/lib/linkedin": {}, "@/lib/blueskyUpload": {}, "@/lib/pinterest": {},
    "@/lib/reconnectNotice": {}, "@/lib/nightlyJobAlert": { alertNightlyJob: async () => { throw new Error("no alert expected"); } } } });
  const res = await callRoute(r.GET, { headers: { authorization: "Bearer s" } });
  assert.deepEqual([res.status, res.body.ok, res.body.storage_cleanup.files_deleted, res.body.storage_cleanup.errors], [200, true, 1, 0]);
  assert.ok(res.body.api_cleanup.errors.length > 0);
  assert.equal(res.body.api_cleanup.uploads_deleted + res.body.api_cleanup.posts_expired, 0);
});

test("accounts, next queue slot, thumbnails, stuck-posts check and notification settings answer as before", async () => {
  const db = oldDb({ scheduled_posts: [post()], notification_preferences: [{ id: "n", user_id: U.me, notify_post_success: true, notify_post_failed: true, notify_reconnect: false }] });
  db.tables.teams[0].queue_schedule = null;
  assert.equal((await callRoute(route("platform-accounts", db).GET)).status, 200);
  assert.equal((await callRoute(route("queue/next-slot", db).GET)).status, 200);
  const thumb = await callRoute(route("admin/set-thumbnail", db).POST, { method: "POST", body: { uploadId: UP.ready, thumbnailPath: `${T.team}/t.jpg` } });
  assert.deepEqual([thumb.status, db.post().thumbnail_path], [200, `${T.team}/t.jpg`]);
  assert.equal((await callRoute(route("health/stuck-posts", db, { mocks: { "@/lib/email": {} } }).GET)).status, 200);
  const prefs = await callRoute(route("notifications/preferences", db).GET);
  assert.deepEqual([prefs.status, prefs.body.preferences.notify_reconnect, prefs.body.preferences.notify_approval_needed], [200, false, true]);
  assert.equal((await callRoute(route("notifications/preferences", db).PUT, { method: "PUT", body: { notify_reconnect: true } })).status, 200);
  assert.equal(plain(db.tables.notification_preferences[0]).notify_reconnect, true);
  const gone = await callRoute(route("platform-accounts", db).DELETE, { method: "DELETE", url: `https://clipdash.test/api/platform-accounts?id=${A.bsky}&confirm=1` });
  assert.deepEqual([gone.status, db.post().status], [200, "failed"]);
});

test("with the API switched off, the Settings page's question about it reads no new table", async () => {
  const db = oldDb();
  const res = await callRoute(route("api-keys", db).GET);
  assert.deepEqual([res.status, res.body.data.enabled, db.refused], [200, false, []]);
});

test("no page reads a new column from the browser", () => {
  const pages = fs.readdirSync(path.join(root, "src"), { recursive: true }).filter((f) => /\.tsx?$/.test(f) && !/^app[\\/]api[\\/]|^lib[\\/]services[\\/]/.test(f));
  let queries = 0;
  for (const f of pages) {
    const text = fs.readFileSync(path.join(root, "src", f), "utf8");
    for (const [, call] of text.matchAll(/\.from\("(?:scheduled_posts|uploads)"\)([\s\S]{0,700})/g)) {
      queries++;
      const chain = call.split(/;\s/)[0];
      for (const column of NEW_POST_COLUMNS) assert.doesNotMatch(chain, new RegExp(`["', ]${column}["', ]`), `${f}: ${column}`);
    }
  }
  assert.ok(queries >= 8);
});
