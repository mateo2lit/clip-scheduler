// Run: node --test scripts/test-account-names.mjs
// Renaming an account keeps what the platform calls it, and disconnecting YouTube clears its video ids.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { callRoute, root, teamAuthAs } from "./harness.mjs";
import { makeDb, loadService, testActor, plain, T, U, A, UP, NOW, HOUR, iso, id, ENV } from "./apiFixtures.mjs";

const route = (db, role = "owner") => loadService("src/app/api/platform-accounts/route.ts", db, { mocks: {
  "@/lib/teamAuth": teamAuthAs({ userId: U.me, teamId: T.team, role }), "@/lib/platformRevoke": { revokeAccounts: async () => {} } } });
const account = (db, aid) => db.tables.platform_accounts.find((a) => a.id === aid);
const rename = (db, body, role) => callRoute(route(db, role).PATCH, { method: "PATCH", body });

test("renaming an account saves only the label; the platform's own name stays", async () => {
  const db = makeDb();
  Object.assign(account(db, A.pin), { profile_name: "jane_real_name", label: "jane_real_name" });
  assert.equal((await rename(db, { id: A.pin, label: "  Recipes " })).status, 200);
  assert.deepEqual([account(db, A.pin).label, account(db, A.pin).profile_name], ["Recipes", "jane_real_name"]);
  // The app is told the typed label now, and never the platform's name.
  const accounts = loadService("src/lib/services/accounts.ts", db, { env: { ...ENV, API_PREVIEW_TEAM_IDS: T.team } });
  const mine = plain(await accounts.listAccounts(testActor())).find((a) => a.id === A.pin);
  assert.deepEqual([mine.display_name, mine.label], ["Recipes", "Recipes"]);
  // A page loaded before this change still sends the old key; an empty name goes back to the platform's.
  assert.equal((await rename(db, { id: A.pin, profile_name: "Old page" })).status, 200);
  assert.deepEqual([account(db, A.pin).label, account(db, A.pin).profile_name], ["Old page", "jane_real_name"]);
  await rename(db, { id: A.pin, label: " " });
  assert.deepEqual([account(db, A.pin).label, account(db, A.pin).profile_name], [null, "jane_real_name"]);
});

test("a rename without a name or by a member is refused, and another team's account is untouched", async () => {
  const db = makeDb();
  assert.equal((await rename(db, { id: A.pin })).status, 400);
  assert.equal((await rename(db, { id: A.pin, label: "x" }, "member")).status, 403);
  await rename(db, { id: A.foreignBsky, label: "x" });
  assert.equal(account(db, A.foreignBsky).label, null);
});

test("the website shows the person's own label first, everywhere it names an account", () => {
  for (const file of ["src/lib/accountNames.ts", "src/app/posted/page.tsx", "src/lib/uploadDefaults.ts", "src/app/uploads/done/page.tsx", "src/app/api/comments/route.ts", "src/app/api/analytics/metrics/route.ts"]) {
    const source = fs.readFileSync(path.join(root, file), "utf8");
    assert.match(source, /\.label \|\| \w+\.profile_name/, file);
    assert.doesNotMatch(source, /profile_name \|\| \w+\.label/, file);
  }
});

test("disconnecting a YouTube account clears its video ids from the post history, and only its own", async () => {
  const post = (n, account, provider, over = {}) => ({ id: id(900 + n), team_id: T.team, user_id: U.me, provider, platform_account_id: account, status: "posted",
    title: "T", platform_post_id: `vid-${n}`, ig_container_id: `vid-${n}`, posted_at: iso(NOW - HOUR), ...over });
  const db = makeDb({ scheduled_posts: [post(1, A.yt, "youtube"), post(2, A.yt, "youtube", { status: "failed" }), post(3, A.ig, "instagram"), post(4, id(77), "youtube")] });
  const res = await callRoute(route(db).DELETE, { method: "DELETE", url: `https://clipdash.test/api/platform-accounts?id=${A.yt}` });
  assert.equal(res.status, 200);
  assert.equal(account(db, A.yt), undefined);
  assert.deepEqual(db.tables.scheduled_posts.map((p) => p.platform_post_id), [null, null, "vid-3", "vid-4"]);
  assert.deepEqual(db.tables.scheduled_posts.map((p) => p.status), ["posted", "failed", "posted", "posted"], "the posts themselves stay");
});

test("disconnecting YouTube, or disconnecting and reconnecting it: a video YouTube already took is never sent again without asking", async () => {
  const held = (n, last_error, over = {}) => ({ id: id(900 + n), group_id: id(950), team_id: T.team, user_id: U.me, provider: "youtube", platform_account_id: A.yt, status: "failed",
    upload_id: UP.ready, title: "T", description: "", ig_container_id: `vid-${n}`, platform_post_id: null, source: "api", approved_at: iso(NOW - HOUR), scheduled_for: iso(NOW - HOUR), created_at: iso(NOW - HOUR), last_error, ...over });
  const db = makeDb({ scheduled_posts: [
    held(1, "Couldn't confirm this with YouTube. Retry checks again and won't post twice."),
    held(2, "YouTube processing failed: codec"), // YouTube refused it, so sending it again is right
    held(3, "This post may have been published, but Clip Dash couldn't save that. Check the platform before retrying, or it may post twice."),
    held(4, "boom", { ig_container_id: null }), // YouTube never had it
    held(5, null, { ig_container_id: null, source: "web", approved_at: null }),
  ] });
  const res = await callRoute(route(db).DELETE, { method: "DELETE", url: `https://clipdash.test/api/platform-accounts?id=${A.yt}` });
  assert.equal(res.status, 200);
  const rows = db.tables.scheduled_posts;
  assert.ok(rows.every((p) => p.ig_container_id === null && p.platform_post_id === null), "no YouTube id is kept");
  assert.equal(rows[0].last_error, "The account was disconnected before we could confirm this post. Check YouTube first.");
  assert.equal(rows[1].last_error, "YouTube processing failed: codec");
  assert.match(rows[2].last_error, /may have been published/);
  assert.equal(rows[3].last_error, "boom");

  // The worst case: the same account is there again and the posts still point at it.
  db.tables.platform_accounts.push({ id: A.yt, provider: "youtube", user_id: U.me, team_id: T.team, profile_name: "yt", label: null, refresh_token: "r" });
  const env = { ...ENV, API_PREVIEW_TEAM_IDS: T.team };
  const retry = loadService("src/app/api/scheduled-posts/[id]/retry/route.ts", db, { env, mocks: { "@/lib/teamAuth": teamAuthAs({ userId: U.me, teamId: T.team, role: "owner" }) } }).PATCH;
  const press = (n, body) => callRoute(retry, { method: "PATCH", url: "https://clipdash.test/", params: { id: id(900 + n) }, body });
  for (const n of [1, 3]) {
    const asked = await press(n);
    assert.deepEqual([asked.status, asked.body.code], [409, "needs_confirm"]);
    // An AI app or key can't answer for the person, whatever its mode.
    for (const mode of ["prepare", "auto"]) {
      const posts = loadService("src/lib/services/posts.ts", db, { env });
      await assert.rejects(posts.retryPost(testActor({ mode }), id(900 + n)), (e) => e.code === "post_not_retryable" && e.details.reason === "may_be_live");
    }
    assert.equal(rows[n - 1].status, "failed");
  }
  assert.equal((await press(4)).status, 200);
  assert.equal((await press(1, { confirm: true })).status, 200);
  assert.equal(rows[0].status, "scheduled");
});
