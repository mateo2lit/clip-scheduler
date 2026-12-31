// Run: node --test scripts/test-worker-account-team.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { loadWorker, workerDb, workerReq, duePost, teamAccount, eqArg } from "./harness.mjs";
import { protectLogins } from "../src/lib/socialLogins.ts";
import { ACCOUNT_NOT_IN_TEAM_MESSAGE } from "../src/lib/ownership.ts";
import { ACCOUNT_REMOVED_MESSAGE } from "../src/lib/postingRules.ts";

const failedWith = (db, id) => db.queries.find((q) => q.table === "scheduled_posts" && q.payload?.status === "failed" && eqArg(q, "id") === id);

async function runDue(post, account) {
  const db = workerDb({ due: [duePost(post)], account });
  const w = await loadWorker(db);
  await w.exports.GET(workerReq());
  return { db, calls: w.calls };
}

test("an account of another team fails the post with a clear message and publishes nothing", async () => {
  const { db, calls } = await runDue({}, teamAccount({ team_id: "t2", user_id: "u9" }));
  assert.equal(failedWith(db, "p1")?.payload.last_error, ACCOUNT_NOT_IN_TEAM_MESSAGE);
  assert.equal(calls.youtube.length, 0);
});

test("a teammate's account in the same team still publishes", async () => {
  const { db, calls } = await runDue({}, teamAccount({ user_id: "u2" }));
  assert.equal(calls.youtube.length, 1);
  assert.equal(failedWith(db, "p1"), undefined);
});

test("a post or account without a team falls back to the same user", async () => {
  assert.equal((await runDue({ team_id: null }, teamAccount())).calls.youtube.length, 1);
  assert.equal((await runDue({}, teamAccount({ team_id: null }))).calls.youtube.length, 1);
  const other = await runDue({ team_id: null }, teamAccount({ user_id: "u9" }));
  assert.equal(failedWith(other.db, "p1")?.payload.last_error, ACCOUNT_NOT_IN_TEAM_MESSAGE);
  const otherAcct = await runDue({}, teamAccount({ team_id: null, user_id: "u9" }));
  assert.equal(otherAcct.calls.youtube.length, 0);
});

test("a post whose account was removed never goes out through the team's remaining account", async () => {
  const { db, calls } = await runDue({ platform_account_id: null }, teamAccount());
  assert.equal(calls.youtube.length, 0);
  assert.equal(failedWith(db, "p1")?.payload.last_error, ACCOUNT_REMOVED_MESSAGE);
  const lookup = db.queries.find((q) => q.table === "platform_accounts" && q.ops.includes("limit"));
  assert.equal(eqArg(lookup, "team_id"), "t");
});

const igRow = (over) => ({ id: "ig1", user_id: "u", team_id: "t", upload_id: null, ig_container_id: "c1",
  ig_container_created_at: new Date().toISOString(), group_id: null, title: "T", description: "",
  platform_account_id: "a1", instagram_settings: {}, youtube_settings: {}, bluesky_settings: {}, ...over });

async function runIg(provider, account) {
  const db = workerDb({ igProcessing: [igRow({ provider })], account });
  const w = await loadWorker(db);
  await w.exports.GET(workerReq());
  return { db, calls: w.calls };
}

test("posts already processing at deploy time: a matching account still finishes them", async () => {
  for (const provider of ["youtube", "tiktok", "instagram", "bluesky"]) {
    const { db } = await runIg(provider, teamAccount({ ig_user_id: "ig-u", platform_user_id: "did:plc:me" }));
    assert.ok(db.queries.some((q) => q.payload?.status === "posted" && eqArg(q, "id") === "ig1"), provider);
  }
});

test("posts already processing: a foreign account stops them before any platform call or token write", async () => {
  for (const provider of ["youtube", "tiktok", "instagram", "bluesky"]) {
    const { db, calls } = await runIg(provider, teamAccount({ team_id: "t2", user_id: "u9", ig_user_id: "ig-u", platform_user_id: "did:plc:x" }));
    assert.equal(failedWith(db, "ig1")?.payload.last_error, ACCOUNT_NOT_IN_TEAM_MESSAGE, provider);
    assert.equal(calls.youtubeApi.length + calls.tiktokToken.length + calls.instagram.length + calls.bluesky.length, 0, provider);
    assert.ok(!db.queries.some((q) => q.table === "platform_accounts" && q.payload), `${provider}: no token write-back`);
  }
});

test("a login that can't be opened puts the post back to be tried again, without blaming the customer's account", async () => {
  const db = workerDb({ due: [duePost({})], account: teamAccount({ refresh_token: "cdlogin:v1:other-key" }) });
  const w = await loadWorker(protectLogins(db, {}));
  await w.exports.GET(workerReq());
  assert.equal(w.calls.youtube.length, 0);
  assert.equal(failedWith(db, "p1"), undefined);
  assert.ok(db.queries.some((q) => q.payload?.status === "scheduled" && /Trying again \(1 of/.test(q.payload.last_error)));
});
