// Run: node --test scripts/test-storage-limits.mjs
// How much video a workspace may keep: 5 GB on the free posts, 25 GB on Creator, 50 GB on Team.
import test from "node:test";
import assert from "node:assert/strict";
import { loadTs, callRoute, nextServer, teamAuthAs } from "./harness.mjs";
import { fakeSupabase } from "./fakeSupabase.mjs";

const GB = 1024 ** 3;
const { storageLimitBytes } = loadTs("src/lib/storageLimits.ts");
const team = (over = {}) => ({ id: "t", plan: null, plan_status: "inactive", trial_ends_at: null, stripe_subscription_id: null, ...over });

const FREE = { "a new workspace": team(), "one without a stored status": team({ plan_status: null }) };
const PAID = {
  Creator: [team({ plan: "creator", plan_status: "active", stripe_subscription_id: "s" }), 25],
  "a Creator trial": [team({ plan: "creator", plan_status: "trialing", trial_ends_at: "2027-01-08", stripe_subscription_id: "s" }), 25],
  Team: [team({ plan: "team", plan_status: "active", stripe_subscription_id: "s" }), 50],
  "a Team trial": [team({ plan: "team", plan_status: "trialing", trial_ends_at: "2027-01-08" }), 50],
};
const ENDED = {
  "a trial that ended": [team({ plan: "creator", trial_ends_at: "2026-12-01" }), 25],
  "a canceled plan": [team({ plan: "creator", plan_status: "canceled" }), 25],
  "a canceled Team plan": [team({ plan: "team", plan_status: "canceled" }), 50],
  "an old subscription": [team({ plan: "none", stripe_subscription_id: "old" }), 25],
};

test("a free workspace gets 5 GB, Creator 25 and Team 50; an ended plan keeps what it had", () => {
  for (const [name, t] of Object.entries(FREE)) assert.equal(storageLimitBytes(t), 5 * GB, name);
  for (const [name, [t, gb]] of Object.entries({ ...PAID, ...ENDED })) assert.equal(storageLimitBytes(t), gb * GB, name);
});

/** Answers of the check before an upload and of saving the upload, for a team already storing `usedGB`. */
async function upload(t, usedGB, sizeGB) {
  const path = "t/1790000000000-a.mp4";
  const fake = fakeSupabase({ teams: [t], free_post_slots: [], uploads: [{ id: "old", team_id: "t", file_size: usedGB * GB, storage_deleted: false }] },
    { objects: { [`clips/${path}`]: { size: sizeGB * GB } } });
  const mocks = { "next/server": nextServer, "@/lib/supabaseAdmin": { supabaseAdmin: fake.client }, "@/lib/teamAuth": teamAuthAs({ teamId: "t", userId: "u", role: "owner" }) };
  const post = (route, body) => callRoute(loadTs(`src/app/api/uploads/${route}/route.ts`, { mocks }).POST, { method: "POST", body });
  const check = await post("check", { file_size: sizeGB * GB });
  const create = await post("create", { bucket: "clips", file_path: path });
  assert.deepEqual([check.status, check.body.error], [create.status, create.body.error], "both give the same answer");
  return check;
}

test("a video over the limit is refused with the limit of that workspace", async () => {
  for (const [t, gb] of [[FREE["a new workspace"], 5], PAID.Creator, PAID.Team]) {
    assert.equal((await upload(t, gb - 1, 1)).status, 200, `${gb} GB exactly fits`);
    const over = await upload(t, gb - 0.5, 1);
    assert.equal(over.status, 403);
    assert.ok(over.body.error.startsWith(`Storage limit reached (${gb} GB). You have 0.5 GB left`), over.body.error);
  }
});

test("imports and conversions read every column the limit depends on, and use the plan's own", async () => {
  const columns = ["plan", "plan_status", "trial_ends_at", "stripe_subscription_id"];
  for (const [route, body] of [["conversions", { upload_id: "up" }], ["imports", { url: "https://clips.twitch.tv/Abc" }], ["imports/cloud", { source: "gdrive", fileId: "abcdefghijklmnop", accessToken: "token-token-token" }]]) {
    for (const [t, gb] of [PAID.Creator, PAID.Team]) {
      const fake = fakeSupabase({ teams: [t], uploads: [{ id: "up", team_id: "t", file_size: gb * GB, storage_deleted: false }] });
      const handler = loadTs(`src/app/api/${route}/route.ts`, {
        mocks: { "next/server": nextServer, "@/lib/supabaseAdmin": { supabaseAdmin: fake.client }, "@/lib/teamAuth": teamAuthAs({ teamId: "t", userId: "u", role: "owner" }) },
        fetch: async () => Response.json({ id: "f", name: "a.mp4", mimeType: "video/mp4", size: String(GB), capabilities: { canDownload: true } }),
      });
      const res = await callRoute(handler.POST, { method: "POST", body });
      assert.equal(res.status, 403, `${route}: ${JSON.stringify(res.body)}`);
      assert.match(res.body.error, route === "imports/cloud" ? new RegExp(`Storage limit reached \\(${gb} GB\\)`) : /Storage nearly full/);
      const picked = fake.calls.find((q) => q.table === "teams").picked;
      for (const column of columns) assert.ok(picked.includes(column), `${route} reads ${column}`);
    }
  }
});
