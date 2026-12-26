// Run: node --test scripts/test-overlay-burn-paths.mjs
import test from "node:test";
import assert from "node:assert/strict";
import * as activeJobs from "../src/lib/activeJobs.ts";
import { loadModule, fakeDb, nextServer, teamAuthAs } from "./harness.mjs";

async function burn(layers) {
  const db = fakeDb({
    teams: () => ({ data: { plan: "creator", plan_status: "active" }, error: null }),
    uploads: () => ({ data: { id: "up1", file_path: "t/x.mp4", file_size: 10 }, error: null }),
    overlay_burn_jobs: (q) => (q.ops.includes("insert") ? { data: { id: "job-1" }, error: null } : { data: [], error: null }),
  });
  const route = loadModule("src/app/api/overlay-burn/route.ts", {
    "next/server": nextServer, "@/lib/supabaseAdmin": { supabaseAdmin: db },
    "@/lib/teamAuth": teamAuthAs({ teamId: "t", userId: "u", role: "member" }),
    "@/lib/ownership": loadModule("src/lib/ownership.ts", {}).exports, "@/lib/activeJobs": activeJobs,
  }, { env: { GITHUB_PAT: "pat", GITHUB_REPO: "owner/repo" }, network: [{ status: 204 }] });
  const res = await route.exports.POST(new Request("https://x", { method: "POST",
    body: JSON.stringify({ sourceUploadId: "up1", overlayConfig: { mode: "x", layers } }) }));
  return { status: res.status, body: await res.json(), route,
    inserted: db.queries.some((q) => q.table === "overlay_burn_jobs" && q.ops.includes("insert")) };
}

test("an image layer pointing at another team's file is refused before anything is stored or dispatched", async () => {
  for (const filePath of ["t2/brand/b.png", "u2/brand/b.png", "t/../t2/brand/b.png"]) {
    const out = await burn([{ type: "image", filePath }]);
    assert.equal(out.status, 403, filePath);
    assert.deepEqual(out.body, { ok: false, error: "That file isn't in your team's storage." });
    assert.equal(out.inserted, false);
    assert.equal(out.route.requests.length, 0, "workflow not dispatched");
  }
});

test("the team's own brand image and text-only layers go through", async () => {
  const out = await burn([{ type: "image", filePath: "t/brand/a.png" }, { type: "text", text: "Hi" }, { type: "image", filePath: "" }]);
  assert.equal(out.status, 200);
  assert.equal(out.inserted, true);
  assert.equal(out.route.requests.length, 1);
});

test("layers that aren't a list are refused", async () => {
  for (const layers of [{ type: "image", filePath: "t2/brand/b.png" }, null, "layers"]) {
    const out = await burn(layers);
    assert.equal(out.status, 400, JSON.stringify(layers));
    assert.deepEqual(out.body, { ok: false, error: "overlayConfig.layers must be a list." });
    assert.equal(out.inserted, false);
    assert.equal(out.route.requests.length, 0, "workflow not dispatched");
  }
});

test("a layer entry that isn't an object is refused before anything is stored or dispatched", async () => {
  for (const bad of [null, 42, "image", true, [{ type: "image" }]]) {
    const out = await burn([{ type: "text", text: "Hi" }, bad]);
    assert.equal(out.status, 400, JSON.stringify(bad));
    assert.deepEqual(out.body, { ok: false, error: "Each overlay layer must be an object." });
    assert.equal(out.inserted, false);
    assert.equal(out.route.requests.length, 0, "workflow not dispatched");
  }
});
