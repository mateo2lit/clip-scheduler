// Run: node --test scripts/test-ai-clip-minutes.mjs
// A large file's audio is measured before transcription starts: longer than stated, it is checked
// against the month's allowance again and counted at its real length.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { loadTs, callRoute, nextServer, teamAuthAs, root } from "./harness.mjs";
import { fakeSupabase } from "./fakeSupabase.mjs";
import * as minutes from "../src/lib/aiClipMinutes.ts";

const NOW = Date.parse("2026-12-26T12:00:00Z");

/** Starts a job said to last `stated` minutes whose chunks of 100 s cover `real` minutes. */
async function start({ stated, real, used = 0 }) {
  const count = Math.ceil((real * 60) / 100);
  const fake = fakeSupabase({
    ai_clip_jobs: [
      { id: "job", user_id: "u", team_id: "t", processing_path: "large", status: "uploading", source_duration_minutes: stated, created_at: "2026-12-26T10:00:00Z" },
      { id: "before", team_id: "t", status: "done", source_duration_minutes: used, created_at: "2026-12-10T10:00:00Z" },
      { id: "failed", team_id: "t", status: "failed", source_duration_minutes: 250, created_at: "2026-12-10T10:00:00Z" },
      { id: "last month", team_id: "t", status: "done", source_duration_minutes: 250, created_at: "2026-11-10T10:00:00Z" },
      { id: "another team", team_id: "t2", status: "done", source_duration_minutes: 250, created_at: "2026-12-10T10:00:00Z" },
    ],
    ai_clip_audio_chunks: Array.from({ length: count }, (_, i) => ({ id: `c${i}`, job_id: "job", chunk_index: i, start_sec: i * 100, end_sec: Math.min((i + 1) * 100, real * 60) })),
  });
  const dispatched = [];
  const route = loadTs("src/app/api/ai-clips/large/[id]/start/route.ts", {
    now: NOW, env: { GITHUB_PAT: "p", GITHUB_REPO: "o/r" },
    mocks: { "next/server": nextServer, "@/lib/supabaseAdmin": { supabaseAdmin: fake.client }, "@/lib/teamAuth": teamAuthAs({ teamId: "t", userId: "u", role: "member" }) },
    fetch: async (url) => { dispatched.push(url); return new Response(null, { status: 204 }); },
  });
  const res = await callRoute(route.POST, { method: "POST", params: { id: "job" } });
  return { ...res, job: fake.tables.ai_clip_jobs.find((j) => j.id === "job"), dispatched: dispatched.length };
}

test("audio as long as stated starts, and keeps the stated length", async () => {
  for (const real of [69.8, 70, 70.9]) {
    const r = await start({ stated: 70, real, used: 229.9 });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.deepEqual([r.job.status, r.job.source_duration_minutes, r.dispatched], ["transcribing", 70, 1]);
  }
});

test("longer audio that still fits starts, and counts at its real length", async () => {
  const r = await start({ stated: 1, real: 90, used: 200 });
  assert.equal(r.status, 200);
  assert.deepEqual([r.job.source_duration_minutes, r.dispatched], [90, 1]);
});

test("longer audio that doesn't fit is stopped before any transcription, and says why", async () => {
  const r = await start({ stated: 1, real: 150, used: 200 });
  assert.equal(r.status, 429);
  assert.equal(r.dispatched, 0);
  assert.equal(r.job.status, "failed", "a failed job uses no minutes");
  assert.equal(r.job.error, r.body.error);
  assert.match(r.body.error, /150 minutes long.*100 minutes of AI Clips left.*No minutes were used/);
});

test("the allowance is the same number everywhere", () => {
  const read = (file) => fs.readFileSync(path.join(root, file), "utf8");
  assert.equal(minutes.MONTHLY_MINUTES, 300);
  for (const route of ["prepare", "prepare-url", "prepare-large"]) {
    assert.match(read(`src/app/api/ai-clips/${route}/route.ts`), new RegExp(`MONTHLY_CREDIT_LIMIT = ${minutes.MONTHLY_MINUTES};`), route);
  }
  const script = read("scripts/ai_clips_allowance.py");
  assert.match(script, new RegExp(`^MONTHLY_MINUTES = ${minutes.MONTHLY_MINUTES}\\r?$`, "m"));
  assert.match(script, new RegExp(`^TOLERANCE_MINUTES = ${minutes.TOLERANCE_MINUTES}\\r?$`, "m"));
});

test("the month starts in UTC and decimal minutes are added numerically", async () => {
  const fake = fakeSupabase({
    ai_clip_jobs: [
      {id:"a", team_id:"t", status:"done", source_duration_minutes:"0.1", created_at:"2026-12-01T00:00:00Z"},
      {id:"b", team_id:"t", status:"done", source_duration_minutes:"0.2", created_at:"2026-12-01T00:01:00Z"},
      {id:"c", team_id:"t", status:"done", source_duration_minutes:"80", created_at:"2026-11-30T23:59:59Z"},
    ],
  });
  const lib=loadTs("src/lib/aiClipMinutes.ts",{now:NOW});
  assert.equal(await lib.minutesUsedThisMonth(fake.client,"t"),0.3);
  assert.equal(await lib.minutesUsedThisMonth(fake.client,"t","b"),0.1);
});

test("the allowance includes very short projects beyond the database page size",async()=>{
  const rows=Array.from({length:1100},(_,i)=>({id:String(i),team_id:"t",status:"done",source_duration_minutes:0.1,created_at:"2026-12-26T10:00:00Z"}));
  const db=fakeSupabase({ai_clip_jobs:rows},{maxRows:1000});
  const lib=loadTs("src/lib/aiClipMinutes.ts",{now:NOW});
  assert.equal(await lib.minutesUsedThisMonth(db.client,"t"),110);
  assert.equal(await lib.minutesUsedThisMonth(db.client,"t","42"),109.9);
});
