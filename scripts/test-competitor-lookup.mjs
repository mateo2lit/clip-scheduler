// Run: node --test scripts/test-competitor-lookup.mjs
// "We couldn't find that account" is only said when the account was really looked up.
import test from "node:test";
import assert from "node:assert/strict";
import { fakeSupabase } from "./fakeSupabase.mjs";
import { loadModule, loadTs, nextServer, teamAuthAs } from "./harness.mjs";

async function add(platform, env, fetch = async () => Response.json({ items: [], error: "NotFound" })) {
  const db = fakeSupabase({ competitor_profiles: [] });
  const { exports } = loadModule("src/app/api/competitors/route.ts", {
    "next/server": nextServer,
    "@/lib/supabaseAdmin": { supabaseAdmin: db.client },
    "@/lib/teamAuth": teamAuthAs({ userId: "u", teamId: "t1", role: "owner" }),
    "@/lib/competitorFetchers": loadTs("src/lib/competitorFetchers.ts", { env, fetch }),
    "@/lib/competitorGrowth": loadTs("src/lib/competitorGrowth.ts"),
  });
  const res = await exports.POST(new Request("https://clipdash.test", { method: "POST", body: JSON.stringify({ platform, handle: "@name" }) }));
  return { status: res.status, error: (await res.json()).error, saved: db.tables.competitor_profiles.length };
}

test("YouTube without a lookup key says it can't add channels now", async () => {
  const r = await add("youtube", {}, () => assert.fail("nothing to ask without a key"));
  assert.equal(r.status, 503);
  assert.match(r.error, /can't be added right now/);
  assert.equal(r.saved, 0);
});

test("an account that was looked up and doesn't exist is reported as not found", async () => {
  for (const [platform, env] of [["youtube", { YOUTUBE_API_KEY: "k" }], ["bluesky", {}]]) {
    const r = await add(platform, env);
    assert.equal(r.status, 404, platform);
    assert.match(r.error, /couldn't find that account/);
    assert.equal(r.saved, 0);
  }
});
