// Run: node --test scripts/test-ai-clip-cancel.mjs
// Cancelling a project: without a saved clip it gives the minutes back, with one it keeps the clips
// and the video counts.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { loadTs, callRoute, nextServer, teamAuthAs, root } from "./harness.mjs";
import { fakeSupabase } from "./fakeSupabase.mjs";

const NOW = Date.parse("2026-12-26T12:00:00Z");
const ACTIVE = ["pending", "uploading", "transcribing", "detecting", "cutting"];
const CLIPS = {
  result_upload_ids: ["clip-1"], result_titles: ["First"], result_subtitles: [[]],
  result_moments_json: [{ index: 0, score: 90 }], clips_generated: 1,
};

/** Cancels `job`. `onUpdate(row, n)` runs just before the n-th write reaches the database. */
async function cancel(over = {}, { onUpdate, ctx = {} } = {}) {
  const fake = fakeSupabase({ ai_clip_jobs: [{
    id: "job", team_id: "t", user_id: "u", status: "cutting", source_duration_minutes: 90, error: null,
    notify_email: true, result_upload_ids: null, clips_generated: null,
    created_at: "2026-12-26T10:00:00Z", updated_at: "2026-12-26T11:59:00Z", ...over,
  }] });
  const row = () => fake.tables.ai_clip_jobs[0];
  let writes = 0;
  const db = { from: (table) => { onUpdate?.(row(), ++writes); return fake.client.from(table); } };
  const route = loadTs("src/app/api/ai-clips/[id]/cancel/route.ts", {
    now: NOW,
    mocks: {
      "next/server": nextServer, "@/lib/supabaseAdmin": { supabaseAdmin: db },
      "@/lib/teamAuth": teamAuthAs({ teamId: "t", userId: "u", role: "member", ...ctx }),
    },
  });
  const res = await callRoute(route.POST, { method: "POST", params: { id: "job" } });
  const used = await loadTs("src/lib/aiClipMinutes.ts", { now: NOW }).minutesUsedThisMonth(fake.client, "t");
  return { status: res.status, body: res.body, job: row(), used };
}

test("without a saved clip, cancelling gives all minutes back, whatever the stage", async () => {
  for (const status of ACTIVE) for (const result_upload_ids of [null, []]) {
    const r = await cancel({ status, result_upload_ids });
    assert.equal(r.status, 200, status);
    assert.deepEqual(r.body, { ok: true, status: "failed", error: "Cancelled. No minutes used." });
    assert.deepEqual([r.job.status, r.job.error, r.used], ["failed", "Cancelled. No minutes used.", 0]);
  }
});

test("with one saved clip, the clips stay and the whole video counts", async () => {
  const r = await cancel(CLIPS);
  assert.equal(r.status, 200);
  assert.equal(r.body.status, "done");
  assert.doesNotMatch(r.body.error, /No minutes/);
  assert.deepEqual([r.job.status, r.job.error, r.used], ["done", r.body.error, 90]);
  for (const key of Object.keys(CLIPS)) assert.deepEqual(r.job[key], CLIPS[key], key);
});

test("a cancelled project with clips is left out of the email about finished projects", async () => {
  assert.equal((await cancel(CLIPS)).job.notify_email, false);
  assert.match(fs.readFileSync(path.join(root, "scripts/ai_clips_notify.py"), "utf8"), /notify_email=eq\.true/);
});

test("a clip saved while cancelling is kept and counts, instead of an error", async () => {
  const r = await cancel({}, { onUpdate: (row, n) => { if (n === 2) Object.assign(row, CLIPS); } });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.deepEqual([r.body.status, r.job.status, r.used], ["done", "done", 90]);
  assert.deepEqual(r.job.result_upload_ids, ["clip-1"]);
});

test("a project that finished or stopped meanwhile keeps its own result", async () => {
  for (const status of ["done", "failed"]) for (const clips of [{}, CLIPS]) {
    const r = await cancel({ status, error: "as it was", ...clips });
    assert.equal(r.status, 409);
    assert.equal(r.body.ok, false);
    assert.deepEqual([r.job.status, r.job.error, r.job.notify_email], [status, "as it was", true]);
  }
  const late = await cancel({}, { onUpdate: (row, n) => { if (n === 2) Object.assign(row, CLIPS, { status: "done" }); } });
  assert.deepEqual([late.status, late.job.status, late.job.error], [409, "done", null]);
});

test("someone else's project can't be cancelled, with or without clips", async () => {
  for (const ctx of [{ userId: "u2" }, { teamId: "t2" }]) for (const clips of [{}, CLIPS]) {
    const r = await cancel(clips, { ctx });
    assert.equal(r.status, 409);
    assert.deepEqual([r.job.status, r.job.error], ["cutting", null]);
  }
});

test("a database error is an error, not a cancelled project", async () => {
  const down = new Proxy({}, { get: (_, prop) => (prop === "then" ? (ok) => ok({ data: null, error: { message: "timeout" } }) : () => down) });
  const route = loadTs("src/app/api/ai-clips/[id]/cancel/route.ts", { mocks: {
    "next/server": nextServer, "@/lib/supabaseAdmin": { supabaseAdmin: { from: () => down } }, "@/lib/teamAuth": teamAuthAs({ teamId: "t", userId: "u" }),
  } });
  const res = await callRoute(route.POST, { method: "POST", params: { id: "job" } });
  assert.deepEqual([res.status, res.body], [500, { ok: false }]);
});

test("the page says what cancelling costs only once a clip exists, and shows the server's answer", () => {
  const page = fs.readFileSync(path.join(root, "src/app/ai-clips/[id]/page.tsx"), "utf8");
  assert.match(page, /job\.canCancel && !!job\.result_upload_ids\?\.length && <p[^>]*>\{CANCEL_KEEPS_CLIPS\}/);
  assert.doesNotMatch(page, /No minutes used/);
  assert.match(page, /status:\s*out\.status,\s*error:\s*out\.error/);
});
