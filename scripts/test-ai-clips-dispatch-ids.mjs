// Run: node --test scripts/test-ai-clips-dispatch-ids.mjs
// The repo is public, so workflow_dispatch inputs are public. AI Clips must dispatch IDs only: the
// pasted link and the user's moment prompt are stored on the job row and read there by the runner.
// Loads the real routes with a mocked database and network; unmocked imports and calls fail.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import * as minutes from "../src/lib/aiClipMinutes.ts";
import * as twitch from "../src/lib/aiClips/twitch.ts";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const URL_IN = "https://www.twitch.tv/videos/123456789";
const PROMPT = "the part where my cat knocks the mic over";

/** Chainable Supabase stand-in: records every query and answers from `responses[table](query)`. */
function fakeDb(responses) {
  const queries = [];
  return {
    queries,
    storage: { from: () => ({ list: async () => ({ data: [{ name: "x" }], error: null }) }) },
    from(table) {
      const q = { table, ops: [], filters: [], payload: null };
      queries.push(q);
      const chain = new Proxy({}, {
        get(_, prop) {
          if (prop === "then") {
            return (resolve) => resolve(responses[table]?.(q) ?? { data: null, error: null });
          }
          return (...args) => {
            q.ops.push(prop);
            q.filters.push([prop,...args]);
            if (prop === "insert" || prop === "update") q.payload = args[0];
            return chain;
          };
        },
      });
      return chain;
    },
  };
}

function load(relative, db, dispatchStatus = 204, reap = async () => {}) {
  const dispatches = [];
  const source = fs.readFileSync(path.join(root, relative), "utf8");
  const compiled = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 }, fileName: relative,
  }).outputText;
  const mocks = {
    "next/server": { NextResponse: { json: (body, init) => Response.json(body, init) } },
    "@/lib/supabaseAdmin": { supabaseAdmin: db },
    "@/lib/teamAuth": { getTeamContext: async () => ({ ok: true, ctx: { teamId: "team-1", userId: "user-1" } }) },
    "@/lib/aiClipMinutes": minutes,
    "@/lib/aiClips/twitch": twitch,
    "@/lib/aiClipJobs": { reapStaleAiClipJobs: reap },
  };
  const exports = {};
  const context = vm.createContext({
    exports, URL, Request, Response, Headers, Promise, JSON, Date, crypto,
    process: { env: { GITHUB_PAT: "pat", GITHUB_REPO: "owner/repo" } },
    console: { error() {}, warn() {}, log() {} },
    require(specifier) {
      if (Object.hasOwn(mocks, specifier)) return mocks[specifier];
      throw new Error(`Unmocked import blocked: ${specifier}`);
    },
    async fetch(url, options) {
      if (!String(url).includes("/actions/workflows/ai-clips.yml/dispatches")) {
        throw new Error(`Unmocked network call blocked: ${url}`);
      }
      dispatches.push(options.body);
      return new Response(null, { status: dispatchStatus });
    },
  });
  new vm.Script(compiled, { filename: relative }).runInContext(context, { timeout: 30000 });
  return { exports, dispatches };
}

function assertIdsOnly(body) {
  assert.ok(!body.includes(URL_IN) && !body.includes("twitch"), `dispatch carries the link: ${body}`);
  assert.ok(!body.includes(PROMPT), `dispatch carries the prompt: ${body}`);
  assert.ok(!body.includes("team-1") && !body.includes("user-1"), `dispatch carries the team or user: ${body}`);
  const { inputs } = JSON.parse(body);
  // The job id only: the runner reads the team and user from the job row.
  assert.deepEqual({ ...inputs }, { job_id: inputs.job_id });
  return inputs;
}

const workflow = () => fs.readFileSync(path.join(root, ".github/workflows/ai-clips.yml"), "utf8").replace(/\r\n/g, "\n");

test("ai-clips.yml never reads the team or user inputs, and runs one job per job id", () => {
  const yml = workflow();
  assert.ok(!/inputs\.(team_id|user_id)/.test(yml), "ai-clips.yml still reads inputs.team_id or inputs.user_id");
  assert.match(yml, /^\s+group: ai-clips-job-\$\{\{ inputs\.job_id \}\}\s*$/m);
});

test("ai-clips.yml still declares the old team and user inputs, optional, so an older deploy's dispatch is accepted", () => {
  const yml = workflow();
  for (const name of ["team_id", "user_id"]) {
    const block = yml.match(new RegExp(`^      ${name}:\\n((?:        .*\\n)+)`, "m"));
    assert.ok(block, `${name} is no longer declared`);
    assert.match(block[1], /required: false/, `${name} is still required`);
  }
});

test("prepare-url stores the link and prompt on the job row and dispatches IDs only", async () => {
  const db = fakeDb({
    teams: () => ({ data: { plan: "team", plan_status: "active" }, error: null }),
    ai_clip_jobs: () => ({ data: [], error: null }),
  });
  const route = load("src/app/api/ai-clips/prepare-url/route.ts", db);
  const res = await route.exports.POST(new Request("https://clipdash.test/api/ai-clips/prepare-url", {
    method: "POST",
    body: JSON.stringify({ source_url: URL_IN, moment_prompt: PROMPT, clip_count: 4, genre: "gaming" }),
  }));
  const out = await res.json();
  assert.equal(out.ok, true, JSON.stringify(out));
  assert.equal(route.dispatches.length, 1);
  const inputs = assertIdsOnly(route.dispatches[0]);
  assert.equal(inputs.job_id, out.jobId);
  // The runner reads these from the row, so the row must have them
  const insert = db.queries.find((q) => q.table === "ai_clip_jobs" && q.ops.includes("insert"));
  assert.equal(insert.payload.id, out.jobId);
  assert.equal(insert.payload.source_url, URL_IN);
  assert.equal(insert.payload.moment_prompt, PROMPT);
  assert.equal(insert.payload.clip_count, 4);
  assert.equal(insert.payload.genre, "gaming");
});

test("start dispatches IDs only for a link job", async () => {
  const db = fakeDb({
    ai_clip_jobs: () => ({
      data: { id: "job-1", team_id: "team-1", status: "pending", source_url: URL_IN, source_file_path: "",
        source_bucket: "clips", moment_prompt: PROMPT },
      error: null,
    }),
  });
  const route = load("src/app/api/ai-clips/[id]/start/route.ts", db);
  const res = await route.exports.POST(new Request("https://clipdash.test/api/ai-clips/job-1/start", { method: "POST" }),
    { params: Promise.resolve({ id: "job-1" }) });
  assert.equal((await res.json()).ok, true);
  assert.equal(assertIdsOnly(route.dispatches[0]).job_id, "job-1");
});

test("start dispatches IDs only for an uploaded file", async () => {
  const db = fakeDb({
    ai_clip_jobs: () => ({
      data: { id: "job-2", team_id: "team-1", status: "pending", source_url: null,
        source_file_path: "team-1/ai_source_job-2.mp4", source_bucket: "clips" },
      error: null,
    }),
  });
  const route = load("src/app/api/ai-clips/[id]/start/route.ts", db);
  const res = await route.exports.POST(new Request("https://clipdash.test/api/ai-clips/job-2/start", { method: "POST" }),
    { params: Promise.resolve({ id: "job-2" }) });
  assert.equal((await res.json()).ok, true);
  assert.equal(assertIdsOnly(route.dispatches[0]).job_id, "job-2");
});

const postLink = (route, source_url = URL_IN) => route.exports.POST(new Request("https://clipdash.test/api/ai-clips/prepare-url", {
  method: "POST", body: JSON.stringify({ source_url }),
}));
const ACTIVE_TEAM = () => ({ data: { plan: "team", plan_status: "active" }, error: null });

test("a link job that can't be started is closed, so it doesn't block the next one", async () => {
  const db = fakeDb({ teams: ACTIVE_TEAM, ai_clip_jobs: () => ({ data: [], error: null }) });
  const res = await postLink(load("src/app/api/ai-clips/prepare-url/route.ts", db, 503));
  const out = await res.json();
  assert.equal(res.status, 502);
  assert.match(out.error, /couldn't start this job/);
  assert.ok(!/GitHub|503/.test(out.error), "the message is for the user, not the technical detail");
  const closed = db.queries.find((q) => q.table === "ai_clip_jobs" && q.ops.includes("update"));
  assert.equal(closed.payload.status, "failed");
});

test("a team with no minutes left can't start a link job, and one with some left can", async () => {
  const withUsage = (minutes) => fakeDb({
    teams: ACTIVE_TEAM,
    ai_clip_jobs: (q) => ({ data: q.ops.includes("gte") ? [{ source_duration_minutes: minutes }] : [], error: null }),
  });
  const full = load("src/app/api/ai-clips/prepare-url/route.ts", withUsage(300));
  assert.equal((await postLink(full)).status, 429);
  assert.equal(full.dispatches.length, 0);
  const some = load("src/app/api/ai-clips/prepare-url/route.ts", withUsage(299));
  assert.equal((await postLink(some)).status, 200);
  assert.equal(some.dispatches.length, 1);
});

test("the minutes shown count every job this month, not just the ones listed", async () => {
  const db = fakeDb({
    ai_clip_jobs: (q) => ({
      data: q.ops.includes("limit") ? [{ id: "j", status: "done", result_moments_json:[{index:0,score:95,subtitles_json:[{word:"unused"}]}], source_duration_minutes: 5, created_at: new Date().toISOString() }]
        : Array.from({ length: 30 }, () => ({ source_duration_minutes: 5 })),
      error: null,
    }),
  });
  const res = await load("src/app/api/ai-clips/route.ts", db).exports.GET(new Request("https://clipdash.test/api/ai-clips"));
  const out = await res.json();
  assert.equal(out.creditsUsed, 150);
  assert.deepEqual(out.data[0].result_moments_json,[{index:0,score:95}]);
  assert.equal(out.data.length, 1);
});

test("an http Twitch link is stored as https, the only kind the runner downloads", async () => {
  for (const [given, stored] of [["http://www.twitch.tv/videos/1", "https://www.twitch.tv/videos/1"],
    [" https://WWW.Twitch.tv/videos/1 ", "https://www.twitch.tv/videos/1"], ["ftp://www.twitch.tv/videos/1", null],
    ["https://twitch.tv.example/videos/1", null],
    ["m.twitch.tv/videos/123456789/?t=2h&share=abc", URL_IN],
    ["twitch.tv/videos/123456789", URL_IN],
    ["https://www.twitch.tv/creator", null], ["https://www.twitch.tv/videos/fake", null],
    ["https://username@www.twitch.tv/videos/123", null], ["https://youtube.com/watch?v=id", null]]) {
    const db = fakeDb({ teams: ACTIVE_TEAM, ai_clip_jobs: () => ({ data: [], error: null }) });
    const res = await postLink(load("src/app/api/ai-clips/prepare-url/route.ts", db), given);
    assert.equal(res.status, stored ? 200 : 400, given);
    const insert = db.queries.find((q) => q.ops.includes("insert"));
    assert.equal(insert?.payload.source_url ?? null, stored, given);
  }
});

test("reading one job first closes the team's dead jobs, so an open page doesn't wait on one", async () => {
  const db = fakeDb({ ai_clip_jobs: () => ({ data: { id: "job-1", status: "failed" }, error: null }) });
  const calls = [];
  const route = load("src/app/api/ai-clips/[id]/route.ts", db, 204, async (team) => { calls.push([team, db.queries.length]); });
  const res = await route.exports.GET(new Request("https://clipdash.test/api/ai-clips/job-1"), { params: Promise.resolve({ id: "job-1" }) });
  assert.equal((await res.json()).job.status, "failed");
  assert.deepEqual(calls, [["team-1", 0]], "closed before the job is read");
});

test("job creation stops when the plan, active project or allowance cannot be verified", async () => {
  for (const step of ["teams", "active", "usage", "empty", "racing"]) {
    const unavailable = {error:{message:"temporary"}};
    const db = fakeDb({
      teams: step === "teams" ? () => unavailable : ACTIVE_TEAM,
      ai_clip_jobs: q => {
        if (step === "active" && q.ops.includes("in")) return unavailable;
        if (step === "usage" && q.ops.includes("gte")) return unavailable;
        if (step === "empty" && q.ops.includes("gte")) return {data:null,error:null};
        if (step === "racing" && q.ops.includes("insert")) return {error:{code:"23505"}};
        return {data:[], error:null};
      },
    });
    const route = load("src/app/api/ai-clips/prepare-url/route.ts", db);
    const res = await postLink(route);
    assert.equal(res.status, step==="racing"?409:503, step);
    assert.equal(route.dispatches.length,0);
    assert.equal(db.queries.filter(q=>q.ops.includes("insert")).length,step==="racing"?1:0);
  }
});

test("older projects use a precise time and stable id cursor, and do not recheck minutes",async()=>{
  const time="2026-12-26T10:12:33.123456+00:00";
  const rows=Array.from({length:24},(_,i)=>({
    id:"eeeee111-1111-4111-ac11-"+String(100-i).padStart(12,"0"),
    created_at:time,status:"done",result_moments_json:[null,{score:82,subtitles_json:[{word:"unused"}]}]
  }));
  let reads=0, reaps=0;
  const db=fakeDb({ai_clip_jobs:q=>{
    if(q.ops.includes("gte")) {reads++;return {data:[{source_duration_minutes:12}]};}
    const filter=q.filters.find(([key])=>key==="or");
    return {data:filter?rows.slice(20):rows.slice(0,21)};
  }});
  const route=load("src/app/api/ai-clips/route.ts",db,204,async()=>{reaps++});
  const page=value=>route.exports.GET(new Request("https://clipdash.test/api/ai-clips?before="+encodeURIComponent(value)));
  const first=await (await page("")).json();
  assert.equal(first.data.length,20);
  assert.equal(first.next,time+"~"+rows[19].id);
  assert.equal(first.creditsUsed,12);
  assert.deepEqual(first.data[0].result_moments_json,[{index:0},{index:1,score:82}]);
  const next=await (await page(first.next)).json();
  assert.equal(next.data.length,4);
  assert.equal(next.next,null);
  assert.equal(new Set([...first.data,...next.data].map(r=>r.id)).size,24);
  assert.equal(reads,1);
  assert.equal(reaps,1);
  const q=db.queries.at(-1);
  assert.deepEqual(q.filters.find(([key])=>key==="or"),["or","created_at.lt."+time+",and(created_at.eq."+time+",id.lt."+rows[19].id+")"]);
  assert.deepEqual(q.filters.find(([key])=>key==="eq"),["eq","team_id","team-1"]);
  assert.deepEqual(q.filters.filter(([key])=>key==="order").map(f=>f[1]),["created_at","id"]);
  assert.equal((await page(first.next+",other")).status,400);
  assert.equal((await page("bad")).status,400);
});

test("project refresh sends one transcript without losing timing or ownership",async()=>{
  const words=[{start:1,end:1.5,word:"sample"}];
  const moment={index:0,media_start:50,media_end:66,start_sec:53,end_sec:62,upload_id:"x",score:81,reason:"Turnaround"};
  const db=fakeDb({ai_clip_jobs:()=>({data:{id:"j",team_id:"team-1",user_id:"user-1",status:"done",
    result_subtitles:[words],result_moments_json:[{...moment,subtitles_json:words}]}})});
  const res=await load("src/app/api/ai-clips/[id]/route.ts",db).exports.GET(new Request("https://clipdash.test/api/ai-clips/j"),{params:{id:"j"}});
  const {job}=await res.json();
  assert.equal(job.user_id,undefined);
  assert.equal(job.canCancel,true);
  assert.deepEqual(job.result_subtitles,[words]);
  assert.deepEqual(job.result_moments_json,[moment]);
});
