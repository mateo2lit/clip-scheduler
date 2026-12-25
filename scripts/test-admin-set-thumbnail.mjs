// Run: node --test scripts/test-admin-set-thumbnail.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { loadModule, fakeDb, nextServer, teamAuthAs, eqArg } from "./harness.mjs";

async function setThumb(role, thumbnailPath) {
  const db = fakeDb({ uploads: () => ({ data: { id: "up1", team_id: "t" }, error: null }),
    scheduled_posts: () => ({ data: null, error: null }) });
  const route = loadModule("src/app/api/admin/set-thumbnail/route.ts", { "next/server": nextServer,
    "@/lib/supabaseAdmin": { supabaseAdmin: db }, "@/lib/teamAuth": teamAuthAs({ teamId: "t", userId: "u", role }),
    "@/lib/ownership": loadModule("src/lib/ownership.ts", {}).exports });
  const res = await route.exports.POST(new Request("https://x", { method: "POST", body: JSON.stringify({ uploadId: "up1", thumbnailPath }) }));
  return { status: res.status, body: await res.json(), update: db.queries.find((q) => q.table === "scheduled_posts" && q.ops.includes("update")) };
}

test("a plain member can't use the backfill endpoint", async () => {
  const out = await setThumb("member", "t/thumbnails/x.jpg");
  assert.equal(out.status, 403);
  assert.equal(out.update, undefined);
});

test("a thumbnail outside the team's folder is refused", async () => {
  const out = await setThumb("owner", "t2/thumbnails/x.jpg");
  assert.equal(out.status, 403);
  assert.equal(out.body.error, "That file isn't in your team's storage.");
  assert.equal(out.update, undefined);
});

test("the update touches only this team's posts of that upload", async () => {
  const out = await setThumb("admin", "t/thumbnails/x.jpg");
  assert.equal(out.status, 200);
  assert.equal(out.update.payload.thumbnail_path, "t/thumbnails/x.jpg");
  assert.equal(eqArg(out.update, "upload_id"), "up1");
  assert.equal(eqArg(out.update, "team_id"), "t");
});
