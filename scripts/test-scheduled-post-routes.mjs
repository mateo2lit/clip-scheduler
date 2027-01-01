// Run: node --test scripts/test-scheduled-post-routes.mjs
// The website's routes for creating, moving, editing, retrying and removing posts, and for
// disconnecting an account that still has posts waiting. In-memory database, real route code.
import test from "node:test";
import assert from "node:assert/strict";
import { loadTs, callRoute, fakeDb, nextServer, teamAuthAs } from "./harness.mjs";
import { fakeSupabase } from "./fakeSupabase.mjs";
import { ACCOUNT_REMOVED_MESSAGE, MAYBE_POSTED_MESSAGE } from "../src/lib/postingRules.ts";

const NOW = Date.parse("2026-12-25T12:00:00Z");
const at = (min) => new Date(NOW + min * 60_000).toISOString();
const account = (over = {}) => ({ id: "a1", provider: "youtube", team_id: "t", user_id: "u", refresh_token: "r", access_token: "a", platform_user_id: "c", ...over });
const row = (over = {}) => ({ id: "p1", team_id: "t", user_id: "u", provider: "tiktok", status: "scheduled", group_id: "g", platform_account_id: "a1",
  upload_id: "up1", title: "Old title", description: "Old text", scheduled_for: at(60), last_error: null, ig_container_id: null, ig_container_created_at: null, ...over });

function setup({ posts = [], accounts = [account()], plan = "active", role = "owner", uploads = [{ id: "up1", team_id: "t", user_id: "u", storage_deleted: false }] } = {}) {
  const d = fakeSupabase({ scheduled_posts: posts, platform_accounts: accounts, uploads, teams: [{ id: "t", plan_status: plan }] }, {unique:{scheduled_posts:[["id"]]}});
  const mocks = {
    "next/server": nextServer, "@/lib/supabaseAdmin": { supabaseAdmin: d.client }, "@/lib/teamAuth": teamAuthAs({ teamId: "t", userId: "u", role }),
    "@/lib/googleRevoke": { revokeYouTubeAccounts: async () => {} }, resend: { Resend: class {} },
  };
  const route = (file) => loadTs(`src/app/api/${file}/route.ts`, { mocks, now: NOW });
  return { d, route, post: (id = "p1") => d.tables.scheduled_posts.find((r) => r.id === id) };
}

// ── Create ───────────────────────────────────────────────────────────────────

async function create(over, opts) {
  const s = setup(opts);
  const body = { provider: "youtube", upload_id: "up1", platform_account_id: "a1", title: "T", description: "D", scheduled_for: at(60), ...over };
  const res = await callRoute(s.route("scheduled-posts/create").POST, { method: "POST", body });
  return { ...res, saved: s.d.tables.scheduled_posts[0] };
}

test("create: a time more than five minutes ago is refused; 'post now' and drafts are not", async () => {
  const past = await create({ scheduled_for: at(-6) });
  assert.equal(past.status, 400);
  assert.match(past.body.error, /already passed/);
  assert.equal(past.saved, undefined);
  assert.equal((await create({ scheduled_for: at(-2) })).status, 200, "a few seconds or minutes late is normal");
  const now = await create({ scheduled_for: at(-45), publish_now: true });
  assert.equal(now.status, 200);
  assert.equal(now.saved.scheduled_for, at(0), "uses the server's clock");
  assert.equal((await create({ scheduled_for: at(-9000), status: "draft" })).status, 200);
});

test("create: without an account id the team's only account is saved on the post; none or several is an error", async () => {
  assert.equal((await create({ platform_account_id: null })).saved.platform_account_id, "a1");
  const none = await create({ platform_account_id: null }, { accounts: [] });
  assert.equal(none.status, 400);
  assert.match(none.body.error, /YouTube isn't connected/);
  const several = await create({ platform_account_id: null }, { accounts: [account(), account({ id: "a2" })] });
  assert.match(several.body.error, /Choose which YouTube account/);
  assert.equal((await create({ platform_account_id: null, status: "draft" }, { accounts: [] })).status, 200);
});

test("create: an account that lost its login, or of another platform, is refused", async () => {
  assert.match((await create({}, { accounts: [account({ refresh_token: null })] })).body.error, /reconnected in Settings/);
  assert.match((await create({}, { accounts: [account({ provider: "x" })] })).body.error, /isn't a YouTube account/);
});

test("create: a failed payment says so instead of asking to subscribe", async () => {
  const owner = await create({}, { plan: "past_due" });
  assert.equal(owner.status, 403);
  assert.equal(owner.body.error, "Your last payment failed. Update your card in Settings to keep scheduling.");
  assert.match((await create({}, { plan: "past_due", role: "member" })).body.error, /Ask the team owner/);
  assert.equal((await create({}, { plan: "canceled" })).body.error, "Subscribe to schedule posts");
});

test("create: text the platform would refuse is refused now", async () => {
  const bsky = { accounts: [account({ provider: "bluesky" })] };
  assert.match((await create({ provider: "bluesky", description: "x".repeat(300) }, bsky)).body.error, /up to 300 characters/);
  assert.equal((await create({ provider: "bluesky", description: "x".repeat(400), bluesky_settings: { description_override: "short" } }, bsky)).status, 200);
  const text = { provider: "bluesky", post_type: "text", upload_id: undefined, text_post_content: { body: "x".repeat(296), hashtags: ["abc"] } };
  assert.equal((await create(text, bsky)).status, 400, "hashtags count");
  assert.match((await create({ title: "x".repeat(101) })).body.error, /100 characters/);
  assert.match((await create({ title: "I <3 it" })).body.error, /< or >/);
  assert.equal((await create({ title: "x".repeat(101), status: "draft" })).status, 200);
});

test("create: a missing title is stored empty, except on YouTube, which needs one", async () => {
  assert.equal((await create({ title: null })).saved.title, "Untitled Clip");
  assert.equal((await create({ title: null, provider: "facebook" }, { accounts: [account({ provider: "facebook" })] })).saved.title, "");
});

// ── Move ─────────────────────────────────────────────────────────────────────

test("reschedule: past times are refused, and moving nothing is reported", async () => {
  const s = setup({ posts: [row(), row({ id: "p2", provider: "x" }), row({ id: "p3", status: "posting" })] });
  const move = (body) => callRoute(s.route("scheduled-posts/reschedule").PATCH, { method: "PATCH", body });
  assert.equal((await move({ groupId: "g", scheduledFor: at(-10) })).status, 400);
  assert.equal((await move({ groupId: "g", scheduledFor: "soon" })).status, 400);
  const ok = await move({ groupId: "g", scheduledFor: at(120) });
  assert.deepEqual(ok.body, { ok: true, updated: 2 });
  assert.equal(s.post("p3").scheduled_for, at(60));
  const gone = await move({ groupId: "other", scheduledFor: at(120) });
  assert.equal(gone.status, 409);
  assert.match(gone.body.error, /no longer waiting/);
});

// ── Edit ─────────────────────────────────────────────────────────────────────

async function edit(post, body) {
  const s = setup({ posts: [post] });
  const res = await callRoute(s.route("scheduled-posts/[id]").PATCH, { method: "PATCH", body, params: { id: "p1" } });
  return { ...res, saved: s.post() };
}
const custom = { tiktok_settings: { privacy_level: "SELF_ONLY", title_override: "TT title", description_override: "TT text" } };

test("edit: changing only the time leaves every text alone", async () => {
  const r = await edit(row(custom), { scheduled_for: at(90) });
  assert.equal(r.status, 200);
  assert.deepEqual([r.saved.title, r.saved.description, r.saved.scheduled_for], ["Old title", "Old text", at(90)]);
  assert.deepEqual(r.saved.tiktok_settings, custom.tiktok_settings);
});

test("edit: new text also replaces the platform's own caption, which is what gets published", async () => {
  const r = await edit(row(custom), { description: "New" });
  assert.deepEqual(r.saved.tiktok_settings, { ...custom.tiktok_settings, description_override: "New" });
  assert.equal(r.saved.title, "Old title");
  assert.equal(r.body.post.description, "New");
  const plain = await edit(row({ tiktok_settings: { privacy_level: "SELF_ONLY" } }), { description: "New" });
  assert.deepEqual(plain.saved.tiktok_settings, { privacy_level: "SELF_ONLY" }, "no caption is added where there was none");
});

test("edit: an empty value or null clears a field and its platform caption", async () => {
  for (const title of ["", null]) {
    const r = await edit(row(custom), { title });
    assert.equal(r.saved.title, "");
    assert.ok(!("title_override" in r.saved.tiktok_settings));
  }
});

test("edit: a text post's words change where they are published from, and can't be emptied", async () => {
  const text = row({ provider: "x", post_type: "text", upload_id: null, title: "", description: "", text_post_content: { body: "Old", hashtags: ["a"], link_url: "https://a.test" } });
  assert.deepEqual((await edit(text, { description: "New" })).saved.text_post_content, { body: "New", hashtags: ["a"], link_url: "https://a.test" });
  assert.equal((await edit(text, { description: " " })).status, 400);
});

test("edit: past times and text the platform refuses are refused; an unchanged due time is fine", async () => {
  assert.equal((await edit(row(), { scheduled_for: at(-30) })).status, 400);
  assert.equal((await edit(row({ scheduled_for: at(-30) }), { scheduled_for: at(-30), title: "N" })).status, 200);
  assert.equal((await edit(row({ provider: "bluesky" }), { description: "x".repeat(301) })).status, 400);
  assert.match((await edit(row({ provider: "youtube" }), { title: "" })).body.error, /need a title/);
  assert.equal((await edit(row(), {})).status, 400);
});

test("edit and remove: a post being published is left alone; a failed one can be removed", async () => {
  assert.equal((await edit(row({ status: "posting" }), { title: "N" })).status, 409);
  const remove = async (status) => {
    const s = setup({ posts: [row({ status })] });
    const res = await callRoute(s.route("scheduled-posts/[id]").DELETE, { method: "DELETE", params: { id: "p1" } });
    return [res.status, s.d.tables.scheduled_posts.length];
  };
  assert.deepEqual(await remove("scheduled"), [200, 0]);
  assert.deepEqual(await remove("failed"), [200, 0]);
  assert.deepEqual(await remove("posting"), [409, 1]);
  assert.deepEqual(await remove("ig_processing"), [409, 1]);
});

// ── Retry ────────────────────────────────────────────────────────────────────

async function retry(over, opts = {}) {
  const s = setup({ posts: [row({ status: "failed", last_error: "x", ...over })], ...opts });
  const res = await callRoute(s.route("scheduled-posts/[id]/retry").PATCH, { method: "PATCH", params: { id: "p1" }, body: opts.body });
  return { ...res, saved: s.post() };
}

test("retry: sends the post again, or checks on it when the platform already has the video", async () => {
  const again = await retry({});
  assert.deepEqual([again.body, again.saved.status], [{ ok: true }, "scheduled"]);
  const check = await retry({ ig_container_id: "pub", last_error: "Still processing at TikTok." });
  assert.deepEqual([check.body, check.saved.status, check.saved.ig_container_created_at], [{ ok: true, rechecking: true }, "ig_processing", at(0)]);
  assert.equal((await retry({ ig_container_id: "pub", last_error: "TikTok publish failed: spam_risk" })).saved.status, "scheduled");
});

test("create: text posts keep the group they are sent with, so one text stays together", async () => {
  const s = setup({ accounts: ["bluesky", "linkedin", "facebook"].map((provider) => account({ id: provider, provider })) });
  const { POST } = s.route("scheduled-posts/create");
  for (const [provider, group_id] of [["bluesky", "g1"], ["linkedin", "g1"], ["facebook", "g2"]]) {
    const body = { provider, group_id, platform_account_id: provider, post_type: "text", text_post_content: { body: "Live at 8" }, scheduled_for: at(60) };
    assert.equal((await callRoute(POST, { method: "POST", body })).status, 200, provider);
  }
  assert.deepEqual(s.d.tables.scheduled_posts.map((p) => [p.provider, p.upload_id, p.group_id]),
    [["bluesky", null, "g1"], ["linkedin", null, "g1"], ["facebook", null, "g2"]]);
});

test("free post refusals explain how to recover on create, edit, retry and recheck", async () => {
  const cases = [
    ["create", {}, "free_post_duplicate", 409, /already scheduled or posted/],
    ["[id]", { provider: "x" }, "free_x_link", 403, /Remove the link/],
    ["[id]/retry", {}, "free_posts_used", 403, /All three free posts/],
    ["[id]/retry", {}, "free_post_changed", 409, /separate post/],
    ["[id]/retry", { ig_container_id: "pub", last_error: "Still processing at TikTok." }, "free_posts_used", 403, /All three free posts/],
  ];
  for (const [route, over, message, status, reason] of cases) {
    const post = row({ status: route.endsWith("retry") ? "failed" : "scheduled", ...over });
    const db = fakeDb({
      teams: () => ({ data: { id: "t", plan_status: "inactive" } }),
      free_post_slots: () => ({ data: [] }),
      uploads: () => ({ data: { id: "up1", team_id: "t", storage_deleted: false } }),
      platform_accounts: () => ({ data: account() }),
      scheduled_posts: q => q.payload ? { error: { message } } : { data: post },
    });
    const method = route === "create" ? "POST" : "PATCH";
    const handler = loadTs(`src/app/api/scheduled-posts/${route}/route.ts`, {
      now: NOW,
      mocks: {
        "next/server": nextServer, "@/lib/supabaseAdmin": { supabaseAdmin: db }, resend: { Resend: class {} },
        "@/lib/teamAuth": teamAuthAs({ teamId: "t", userId: "u", role: "owner" }),
      },
    })[method];
    const body = method === "POST" ? { ...post, provider: "youtube" } : { description: "example.com" };
    const result = await callRoute(handler, { method, params: { id: post.id }, body });
    assert.equal(result.status, status, JSON.stringify(result.body));
    assert.equal(result.body.ok, false);
    assert.match(result.body.error, reason);
    if (over.ig_container_id) {
      assert.equal(db.queries.find(q => q.payload)?.payload.status, "ig_processing");
    }
  }
});

test("create: a plan or free posts that can't be read ask to try again, never to subscribe", async () => {
  const down = { data: null, error: { code: "57014", message: "statement timeout" } };
  const missing = { data: null, error: { code: "PGRST205", message: "no such table" } };
  const free = { data: { id: "t", plan_status: "inactive" } };
  for (const [teams, slots, status, reason] of [
    [down, { data: [] }, 503, /try again/],
    [free, down, 503, /try again/],
    [free, missing, 403, /Subscribe/], // the code is live before the migration: as it was without free posts
  ]) {
    const db = fakeDb({ teams: () => teams, free_post_slots: () => slots });
    const mocks = { "next/server": nextServer, "@/lib/supabaseAdmin": { supabaseAdmin: db }, "@/lib/teamAuth": teamAuthAs({ teamId: "t", userId: "u", role: "owner" }) };
    const { POST } = loadTs("src/app/api/scheduled-posts/create/route.ts", { now: NOW, mocks });
    const result = await callRoute(POST, { method: "POST", body: {} });
    assert.equal(result.status, status);
    assert.match(result.body.error, reason);
    assert.equal(db.queries.some((q) => q.table === "scheduled_posts"), false);

    if (teams === down) continue;
    const plan = loadTs("src/app/api/team/plan/route.ts", { mocks: { ...mocks, "@/lib/stripe": {} } });
    const answer = await callRoute(plan.GET, { method: "GET" });
    assert.equal(answer.status, slots === missing ? 200 : 500, "the pages keep their controls open when they don't know");
    if (slots === missing) assert.equal(answer.body.free_remaining, 0);
  }
});

test("retry: a post that may be live needs a yes; without it nothing changes", async () => {
  for (const over of [{ provider: "facebook" }, { provider: "x", ig_container_id: "m1" }]) {
    const unasked = await retry({ ...over, last_error: MAYBE_POSTED_MESSAGE });
    assert.equal(unasked.status, 409);
    assert.equal(unasked.body.code, "needs_confirm");
    assert.match(unasked.body.error, /could post it twice/);
    assert.equal(unasked.saved.status, "failed");
    assert.equal(unasked.saved.last_error, MAYBE_POSTED_MESSAGE);
    assert.equal((await retry({ ...over, last_error: MAYBE_POSTED_MESSAGE }, { body: { confirm: "yes" } })).status, 409, "only true counts");
    const confirmed = await retry({ ...over, last_error: MAYBE_POSTED_MESSAGE }, { body: { confirm: true } });
    assert.equal(confirmed.status, 200);
    assert.equal(confirmed.saved.status, over.ig_container_id ? "ig_processing" : "scheduled");
  }
  assert.equal((await retry({ ig_container_id: "pub", last_error: MAYBE_POSTED_MESSAGE })).body.rechecking, true, "TikTok is only asked");
});

test("retry: refused when the post's account is gone, even if the team has another", async () => {
  for (const over of [{ platform_account_id: null }, { platform_account_id: "gone" }]) {
    const r = await retry(over);
    assert.equal(r.status, 409);
    assert.equal(r.body.error, ACCOUNT_REMOVED_MESSAGE);
    assert.equal(r.saved.status, "failed");
  }
});

test("retry: refused when the video file has been removed", async () => {
  const r = await retry({}, { uploads: [{ id: "up1", storage_deleted: true }] });
  assert.equal(r.status, 410);
  assert.match(r.body.error, /removed from storage/);
});

// ── Disconnect ───────────────────────────────────────────────────────────────

test("disconnect: with posts waiting it asks first, then fails them before the account goes", async () => {
  const s = setup({ posts: [row(), row({ id: "p2", status: "ig_processing" }), row({ id: "p3", status: "posted" }), row({ id: "p4", platform_account_id: "a2" })],
    accounts: [account({ provider: "tiktok" }), account({ id: "a2", provider: "tiktok", platform_user_id: "d" })] });
  const disconnect = (q) => callRoute(s.route("platform-accounts").DELETE, { method: "DELETE", url: `https://clipdash.test/api/platform-accounts?${q}` });
  const ask = await disconnect("id=a1");
  assert.equal(ask.status, 409);
  assert.equal(ask.body.ok, false);
  assert.equal(ask.body.needs_confirm, true);
  assert.equal(ask.body.scheduled_count, 2);
  assert.equal(s.d.tables.platform_accounts.length, 2);
  assert.equal(s.post().status, "scheduled");

  const done = await disconnect("id=a1&confirm=1");
  assert.equal(done.status, 200);
  assert.deepEqual(s.d.tables.platform_accounts.map((a) => a.id), ["a2"]);
  assert.deepEqual([s.post().status, s.post().last_error], ["failed", ACCOUNT_REMOVED_MESSAGE]);
  assert.deepEqual(["p2", "p3", "p4"].map((id) => s.post(id).status), ["ig_processing", "posted", "scheduled"]);
});

test("disconnect: a post waiting for approval counts as waiting, and is stopped with the reason too", async () => {
  const s = setup({ posts: [row({ status: "pending_approval", source: "api" })], accounts: [account({ provider: "tiktok" })] });
  const disconnect = (q) => callRoute(s.route("platform-accounts").DELETE, { method: "DELETE", url: `https://clipdash.test/api/platform-accounts?${q}` });
  assert.deepEqual([(await disconnect("id=a1")).body.scheduled_count, s.post().status], [1, "pending_approval"]);
  assert.equal((await disconnect("id=a1&confirm=1")).status, 200);
  assert.deepEqual([s.post().status, s.post().last_error], ["failed", ACCOUNT_REMOVED_MESSAGE]);
});

test("disconnect: an account with nothing waiting goes at once, by id or by platform", async () => {
  for (const q of ["id=a1", "provider=youtube"]) {
    const s = setup({ posts: [row({ status: "posted" })] });
    const res = await callRoute(s.route("platform-accounts").DELETE, { method: "DELETE", url: `https://clipdash.test/api/platform-accounts?${q}` });
    assert.equal(res.status, 200, q);
    assert.equal(s.d.tables.platform_accounts.length, 0);
  }
});

test("an AI Clips retry uses one post, even if the first response was lost", async () => {
  for (const provider of ["youtube","x"]) {
    const s=setup({accounts:[account({provider})]});
    const body={provider, upload_id:"up1", platform_account_id:"a1", group_id:crypto.randomUUID(),
      clip_request_id:crypto.randomUUID(), title:"Test", description:"Clip", scheduled_for:at(60)};
    const POST=s.route("scheduled-posts/create").POST;
    const send=(over={})=>callRoute(POST,{method:"POST",body:{...body,...over}});
    const responses=await Promise.all([send(),send()]);
    for(const res of responses) {
      assert.equal(res.status,200,JSON.stringify(res.body));
      assert.equal(res.body.scheduledPost.id,body.clip_request_id);
    }
    assert.equal((await send()).body.replayed,true);
    for(const change of [{title:"other"},{scheduled_for:at(61)},{group_id:crypto.randomUUID()},{privacy_status:"public"}]) {
      assert.equal((await send(change)).status,409);
    }
    assert.equal((await send({clip_request_id:"bad"})).status,400);
    assert.equal((await send({publish_now:true})).status,400);
    assert.equal((await send({status:"draft"})).status,400);
    assert.equal(s.d.tables.scheduled_posts.length,1);
    assert.equal(s.post(body.clip_request_id).title,"Test");
  }
});

test("delivery recovery returns only the sender's own receipt fields", async () => {
  const ids=Array.from({length:3},()=>crypto.randomUUID());
  const s=setup({posts:[row({id:ids[0]}),row({id:ids[1],team_id:"other"}),row({id:ids[2],user_id:"someone"})]});
  const check=ids=>callRoute(s.route("ai-clips/deliveries").POST,{method:"POST",body:{ids}});
  const res=await check(ids);
  assert.equal(res.status,200);
  assert.deepEqual(res.body.posts,[{id:ids[0],group_id:"g",upload_id:"up1",platform_account_id:"a1",scheduled_for:at(60),status:"scheduled"}]);
  for(const value of [null,[],[{}],["bad"],Array(101).fill(ids[0])]) assert.equal((await check(value)).status,400);
});
