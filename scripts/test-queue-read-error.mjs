// Run: node --test scripts/test-queue-read-error.mjs
// A failed read is not "no schedule yet": Settings saves default times for that, over the saved ones.
import test from "node:test";
import assert from "node:assert/strict";
import { fakeDb, loadTs, nextServer, teamAuthAs } from "./harness.mjs";

async function get(answer) {
  const { GET } = loadTs("src/app/api/queue/route.ts", { mocks: {
    "next/server": nextServer,
    "@/lib/supabaseAdmin": { supabaseAdmin: fakeDb({ teams: () => answer }) },
    "@/lib/teamAuth": teamAuthAs({ userId: "u", teamId: "t", role: "owner" }),
  } });
  const res = await GET(new Request("https://clipdash.test/api/queue"));
  return { status: res.status, body: await res.json() };
}

test("a failed read answers 500, without a schedule", async () => {
  const { status, body } = await get({ data: null, error: { message: "timeout" } });
  assert.equal(status, 500);
  assert.equal(body.ok, false);
  assert.ok(!("schedule" in body));
});

test("a saved schedule and a new team answer as before", async () => {
  const schedule = { slots: [], randomize: true, timezone: "UTC" };
  assert.deepEqual((await get({ data: { queue_schedule: schedule }, error: null })).body, { ok: true, schedule });
  assert.deepEqual((await get({ data: { queue_schedule: null }, error: null })).body, { ok: true, schedule: null });
});
