// Run: node --test scripts/test-create-post-ownership.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { loadModule, fakeDb, nextServer, teamAuthAs, eqArg } from "./harness.mjs";
import * as ownership from "../src/lib/ownership.ts";

const UPLOADS = {
  up1: { id: "up1", team_id: "t", user_id: "u2" },
  upOther: { id: "upOther", team_id: "t2", user_id: "u9" },
  upLegacyMine: { id: "upLegacyMine", team_id: null, user_id: "u" },
  upLegacyTheirs: { id: "upLegacyTheirs", team_id: null, user_id: "u9" },
};
const ACCOUNTS = { a1: { id: "a1", team_id: "t", user_id: "u2" }, aOther: { id: "aOther", team_id: "t2", user_id: "u9" } };

async function create(over) {
  const db = fakeDb({
    teams: () => ({ data: { plan_status: "active" }, error: null }),
    uploads: (q) => ({ data: UPLOADS[eqArg(q, "id")] ?? null, error: null }),
    platform_accounts: (q) => ({ data: ACCOUNTS[eqArg(q, "id")] ?? null, error: null }),
    scheduled_posts: (q) => (q.payload ? { data: { id: "new", ...q.payload[0] }, error: null } : { data: [], error: null }),
  });
  const route = loadModule("src/app/api/scheduled-posts/create/route.ts", {
    "next/server": nextServer,
    "@/lib/supabaseAdmin": { supabaseAdmin: db },
    "@/lib/teamAuth": teamAuthAs({ teamId: "t", userId: "u", role: "member" }),
    "@/lib/scheduledPostSettings": loadModule("src/lib/scheduledPostSettings.ts", {}).exports,
    "@/lib/accountLimits": loadModule("src/lib/accountLimits.ts", {}).exports,
    "@/lib/ownership": ownership,
  });
  const body = { provider: "youtube", upload_id: "up1", platform_account_id: "a1",
    scheduled_for: "2026-12-20T15:00:00.000Z", title: "T", description: "D", ...over };
  const res = await route.exports.POST(new Request("https://clipdash.test/api/scheduled-posts/create",
    { method: "POST", body: JSON.stringify(body) }));
  return { status: res.status, body: await res.json(),
    inserted: db.queries.some((q) => q.table === "scheduled_posts" && q.ops.includes("insert")) };
}

test("a team upload and a teammate's account in the same team are accepted", async () => {
  const out = await create({});
  assert.equal(out.status, 200);
  assert.ok(out.inserted);
});

test("an upload from another team, or an unknown upload id, is refused", async () => {
  for (const upload_id of ["upOther", "nope"]) {
    const out = await create({ upload_id });
    assert.equal(out.status, 403, upload_id);
    assert.deepEqual(out.body, { ok: false, error: "That video isn't in your team." });
    assert.ok(!out.inserted);
  }
});

test("an account from another team is refused", async () => {
  const out = await create({ platform_account_id: "aOther" });
  assert.equal(out.status, 403);
  assert.equal(out.body.error, "That account isn't connected to your team.");
  assert.ok(!out.inserted);
});

test("legacy upload without a team: the caller's own is accepted, someone else's refused", async () => {
  assert.equal((await create({ upload_id: "upLegacyMine" })).status, 200);
  assert.equal((await create({ upload_id: "upLegacyTheirs" })).status, 403);
});

test("the thumbnail must be in the team's folder or the caller's own folder", async () => {
  assert.equal((await create({ thumbnail_path: "t/thumbnails/1-auto.jpg" })).status, 200);
  assert.equal((await create({ thumbnail_path: "u/thumbnails/1-auto.jpg" })).status, 200);
  for (const thumbnail_path of ["t2/thumbnails/x.jpg", "u2/thumbnails/x.jpg", "t/../t2/x.jpg"]) {
    const out = await create({ thumbnail_path });
    assert.equal(out.status, 403, thumbnail_path);
    assert.equal(out.body.error, "That file isn't in your team's storage.");
    assert.ok(!out.inserted);
  }
});

test("scheduled_for must be a date; a draft may still omit it", async () => {
  const bad = await create({ scheduled_for: "next tuesday" });
  assert.equal(bad.status, 400);
  assert.equal(bad.body.error, "scheduled_for isn't a valid date.");
  assert.equal((await create({ status: "draft", scheduled_for: undefined })).status, 200);
});

test("text posts have no upload to check", async () => {
  const out = await create({ provider: "bluesky", post_type: "text", upload_id: undefined, text_post_content: { body: "hi" } });
  assert.equal(out.status, 200);
});
