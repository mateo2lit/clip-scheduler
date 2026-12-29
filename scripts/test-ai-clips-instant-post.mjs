// Run: node --test scripts/test-ai-clips-instant-post.mjs
// AI Clips instant post: Post reserves the captioned upload before its render finishes, and the
// worker holds scheduled posts until their captions are ready. Loads the real code with mocked
// database and network; any unmocked import or network call fails the test.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import * as groupSummary from "../src/lib/groupSummary.ts";
import * as ownership from "../src/lib/ownership.ts";
import { plainModules } from "./harness.mjs";
import * as activeJobs from "../src/lib/activeJobs.ts";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const renderGateModule = await import("../src/lib/renderGate.ts");

/** Minimal chainable Supabase stand-in: records every query and answers from `responses[table]`. */
function fakeDb(responses) {
  const queries = [];
  return {
    queries,
    storage: {
      from: () => ({
        createSignedUrl: async (p) => ({ data: { signedUrl: `https://storage.example.invalid/${p}` }, error: null }),
        remove: async () => ({ data: null, error: null }),
      }),
    },
    auth: { admin: { getUserById: async () => ({ data: { user: { email: "user@example.invalid" } } }) } },
    from(table) {
      // The worker's "which uploads are still rendering?" list query gets a list in production;
      // responders written for single-row upload lookups shouldn't have to know about it.
      const answer = (t, q) => {
        const r = responses[t]?.(q) ?? { data: null, error: null };
        const isRenderingList = t === "uploads" && q.args.some(([op, c, v]) => op === "eq" && c === "render_status" && v === "rendering");
        return isRenderingList && !Array.isArray(r.data) ? { data: [], error: null } : r;
      };
      const q = { table, ops: [], args: [], payload: null };
      queries.push(q);
      const chain = new Proxy({}, {
        get(_, prop) {
          if (prop === "then") {
            return (resolve, reject) => Promise.resolve(answer(table, q)).then(resolve, reject);
          }
          return (...args) => {
            q.ops.push(prop);
            q.args.push([prop, ...args]);
            if (prop === "upsert" || prop === "update" || prop === "insert") q.payload = args[0];
            return chain;
          };
        },
      });
      return chain;
    },
  };
}

function load(relative, mocks, { network = [], env = {} } = {}) {
  const pendingNetwork = [...network];
  const requests = [];
  const source = fs.readFileSync(path.join(root, relative), "utf8");
  const compiled = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 }, fileName: relative,
  }).outputText;
  const exports = {};
  const context = vm.createContext({
    exports, URL, URLSearchParams, Request, Response, Headers, Promise, Buffer, Uint8Array, Date, JSON, Math, crypto,
    process: { env },
    console: { error() {}, warn() {}, log() {} },
    require(specifier) {
      if (Object.hasOwn(mocks, specifier)) return mocks[specifier];
      if (specifier === "@/lib/retryAiClipBurn") return load("src/lib/retryAiClipBurn.ts", mocks, { env }).exports;
      if (specifier === "@/lib/groupSummary") return groupSummary;
      if (specifier === "@/lib/ownership") return ownership;
      if (Object.hasOwn(plainModules, specifier)) return plainModules[specifier];
      if (specifier === "@/lib/workerSecret") return { getWorkerSecret: () => (env.WORKER_SECRET ?? "").trim(), getCronSecret: () => (env.CRON_SECRET ?? "").trim() };
      throw new Error(`Unmocked import blocked: ${specifier}`);
    },
    async fetch(url, options) {
      requests.push({ url: new URL(String(url)), options });
      const next = pendingNetwork.shift();
      if (!next) throw new Error(`Unmocked network call blocked: ${url}`);
      next.inspect?.(new URL(String(url)), options);
      return Response.json(next.body ?? {}, { status: next.status ?? 200 });
    },
  });
  new vm.Script(compiled, { filename: relative }).runInContext(context, { timeout: 30000 });
  return { exports, requests, pendingNetwork };
}

function loadWorker(db) {
  const noop = async () => {};
  return load("src/app/api/worker/run-scheduled/route.ts", {
    "next/server": { NextResponse: { json: (body, init) => Response.json(body, init) } },
    "@/lib/supabaseAdmin": { supabaseAdmin: db },
    "@/lib/youtubeUpload": { CATEGORY_IDS: {} },
    "@/lib/tiktokUpload": {},
    "@/lib/tiktok": {},
    "@/lib/facebookUpload": {},
    "@/lib/instagramUpload": {},
    "@/lib/linkedinUpload": {},
    "@/lib/xUpload": {},
    "@/lib/pinterestUpload": {},
    "@/lib/snapchatUpload": {},
    "@/lib/youtube": {},
    "@/lib/email": { sendPostSuccessEmail: noop, sendPostFailedEmail: noop, sendReconnectEmail: noop, sendGroupSummaryEmail: noop },
    "@/lib/postOptions": { blueskyExtras: () => ({}), tiktokPostInfoExtras: () => ({}), youtubeExtras: () => ({}), instagramContainerExtras: () => ({}), pinterestExtras: () => ({}) },
    "@/lib/blueskyUpload": {},
    "@/lib/renderGate": renderGateModule,
    // These rows have no `source` (website rows), which the real check publishes without a query;
    // it is tested in test-worker-claim-approval.mjs.
    "@/lib/services/claimApproval": { approvalAtClaim: async () => "publish" },
  }, { env: { WORKER_SECRET: "s" } });
}

const workerReq = () => new Request("https://clipdash.test/api/worker/run-scheduled?token=s", { method: "POST" });
const eqArg = (q, col) => q.args.find(([op, c]) => op === "eq" && c === col)?.[2];

// ── Worker ───────────────────────────────────────────────────────────────────

function dueYoutubePostDb(upload) {
  return fakeDb({
    scheduled_posts: (q) => {
      if (q.ops.includes("lte") && !q.payload) {
        return { data: [{ id: "p1", user_id: "u", team_id: "t", upload_id: "up1", provider: "youtube", status: "scheduled",
          platform_account_id: "a1", title: "T", description: "", group_id: null }], error: null };
      }
      if (q.payload?.status === "posting") return { data: [{ id: "p1" }], error: null };
      return { data: [], error: null };
    },
    uploads: () => ({ data: { id: "up1", bucket: "clips", file_path: "t/x.mp4", file_size: 10, ...upload }, error: null }),
    notification_preferences: () => ({ data: null, error: null }),
  });
}

test("Worker: a post whose captions are still rendering is skipped and NOT claimed", async () => {
  const db = dueYoutubePostDb({ render_status: "rendering", render_started_at: new Date().toISOString() });
  const res = await loadWorker(db).exports.GET(workerReq());
  const body = await res.json();
  assert.equal(body.results[0].reason, "waiting_for_render");
  assert.ok(!db.queries.some((q) => q.payload?.status === "posting"), "not claimed");
});

test("Worker: a failed render fails the post with the captions message", async () => {
  const db = dueYoutubePostDb({ render_status: "failed", render_started_at: new Date().toISOString() });
  await loadWorker(db).exports.GET(workerReq());
  // eq id=p1 excludes the stuck-"posting" cleanup, which also writes status "failed"
  const failed = db.queries.find((q) => q.table === "scheduled_posts" && q.payload?.status === "failed" && eqArg(q, "id") === "p1");
  assert.ok(failed, "post marked failed");
  assert.match(failed.payload.last_error, /Captions couldn't be added/);
});

test("Worker: waiting posts don't use up the batch", async () => {
  // 6 rendering posts + 1 ready post due: the ready one must still be claimed.
  const posts = Array.from({ length: 7 }, (_, i) => ({ id: `p${i}`, user_id: "u", team_id: "t", upload_id: i < 6 ? "busy" : "ready",
    provider: "youtube", status: "scheduled", platform_account_id: "a1", title: "T", description: "", group_id: null }));
  const claimed = [];
  const db = fakeDb({
    scheduled_posts: (q) => {
      if (q.ops.includes("lte") && !q.payload) return { data: posts, error: null };
      if (q.payload?.status === "posting") { const id = eqArg(q, "id"); claimed.push(id); return { data: [{ id }], error: null }; }
      return { data: [], error: null };
    },
    uploads: (q) => {
      const id = eqArg(q, "id");
      return { data: id === "busy" ? { id, render_status: "rendering", render_started_at: new Date().toISOString() }
        : { id, bucket: "clips", file_path: "t/x.mp4", render_status: null }, error: null };
    },
    platform_accounts: () => ({ data: null, error: null }),
    notification_preferences: () => ({ data: null, error: null }),
  });
  await loadWorker(db).exports.GET(workerReq());
  assert.deepEqual(claimed, ["p6"]);
});

// ── API routes ───────────────────────────────────────────────────────────────

const teamAuthOk = { getTeamContext: async () => ({ ok: true, ctx: { teamId: "t", userId: "u", role: "owner" } }) };
const nextServer = { NextResponse: { json: (body, init) => Response.json(body, init) } };
const githubDispatch = { inspect: (u) => assert.match(u.pathname, /ai-clip-burn\.yml\/dispatches$/), status: 204, body: {} };

function routeMocks(db, dispatched) {
  return {
    "next/server": nextServer,
    "@/lib/supabaseAdmin": { supabaseAdmin: db },
    "@/lib/teamAuth": teamAuthOk,
    "@/lib/aiClipBurn": {
      BURN_MODES: ["portrait_auto", "portrait_blur", "portrait_crop", "portrait_45", "square", "landscape"],
      dispatchBurnWorkflow: async (inputs) => { dispatched.push(inputs); },
    },
    "@/lib/renderGate": renderGateModule,
    "@/lib/activeJobs": activeJobs,
    "@/lib/services/posts": { NOT_SKIPPED_APPROVAL_FILTER: "source.eq.web,approved_at.not.is.null", POST_COLUMNS: "*", retryForApproval: async () => [],
      skippedApproval: () => false, isMissingColumn: (e) => e?.code === "42703" || e?.code === "PGRST204" },
  };
}

const activeTeam = () => ({ data: { plan: "team", plan_status: "active" }, error: null });

test("burn-clip reserves the captioned upload and returns its id", async () => {
  const dispatched = [];
  const db = fakeDb({
    teams: activeTeam,
    ai_clip_jobs: () => ({ data: { id: "j", team_id: "t", status: "done", result_upload_ids: ["src1"],
      result_subtitles: [[]], result_titles: ["Hello"] }, error: null }),
    uploads: (q) => q.ops.includes("insert") ? { data: null, error: null } : { data: { file_path: "t/src.mp4", bucket: "clips" }, error: null },
    ai_clip_burn_jobs: () => ({ data: null, error: null }),
  });
  const route = load("src/app/api/ai-clips/[id]/burn-clip/route.ts", routeMocks(db, dispatched),
    { network: [githubDispatch], env: { GITHUB_PAT: "pat" } });
  const res = await route.exports.POST(new Request("https://x/api/ai-clips/j/burn-clip", { method: "POST",
    body: JSON.stringify({ clip_index: 0, subtitle_style: {}, mode: "portrait_auto" }) }), { params: Promise.resolve({ id: "j" }) });
  const body = await res.json();
  assert.equal(body.ok, true);
  assert.ok(body.uploadId && body.burnJobId, "returns both ids");
  const reserve = db.queries.find((q) => q.table === "uploads" && q.ops.includes("insert"));
  assert.ok(reserve, "reserves an uploads row");
  assert.equal(reserve.payload.id, body.uploadId);
  assert.equal(reserve.payload.render_status, "rendering");
  assert.equal(reserve.payload.render_job_id, body.burnJobId);
  assert.equal(reserve.payload.file_path, `t/ai_burned_${body.burnJobId}.mp4`);
  assert.equal(reserve.payload.file_size, null);
  assert.ok(reserve.payload.render_started_at);
  assert.equal(dispatched.at(-1)?.upload_id, body.uploadId, "workflow is told which row to fill");
  assertNoPrivateLink(dispatched.at(-1));
});

/**
 * Workflow inputs are public (public repo): a signed Storage URL there would open the user's private
 * clip, and the title is the user's content. The burn workflow reads mode and title from the DB.
 */
function assertNoPrivateLink(inputs) {
  const text = JSON.stringify(inputs);
  assert.ok(!text.includes("storage.example.invalid"), `dispatch carries a signed Storage URL: ${text}`);
  assert.ok(!/token=|sign/i.test(text), `dispatch carries a signed link: ${text}`);
  assert.ok(!text.includes("Hello"), `dispatch carries the clip title: ${text}`);
  assert.deepEqual(Object.keys(inputs).sort(), ["burn_job_id", "output_path", "team_id", "upload_id", "user_id"]);
}

test("retry re-renders into the same upload and restarts its clock", async () => {
  const dispatched = [];
  const db = fakeDb({
    ai_clip_burn_jobs: (q) => q.ops.includes("insert") ? { data: null, error: null }
      : { data: { id: "b1", team_id: "t", source_job_id: "j", clip_index: 0, source_clip_path: "t/src.mp4",
          subtitle_data: [], subtitle_style: {}, mode: "portrait_auto", status: "failed" }, error: null },
    uploads: (q) => {
      if (q.ops.includes("update")) return { data: {id:"up1"}, error: null };
      if (eqArg(q, "render_job_id") === "b1") return { data: { id: "up1", file_path: "t/ai_burned_b1.mp4" }, error: null };
      return { data: { bucket: "clips" }, error: null };
    },
    ai_clip_jobs: () => ({ data: { result_titles: ["Hello"] }, error: null }),
  });
  const route = load("src/app/api/ai-clips/burn/[id]/retry/route.ts", routeMocks(db, dispatched), { env: { GITHUB_PAT: "pat" } });
  const res = await route.exports.POST(new Request("https://x", { method: "POST" }), { params: Promise.resolve({ id: "b1" }) });
  const body = await res.json();
  assert.equal(body.ok, true);
  assert.equal(body.uploadId, "up1", "same reserved upload");
  const upd = db.queries.find((q) => q.table === "uploads" && q.ops.includes("update"));
  assert.equal(upd.payload.render_status, "rendering");
  assert.equal(upd.payload.render_job_id, body.burnJobId);
  assert.ok(upd.payload.render_started_at, "20-minute clock restarts");
  assert.equal(dispatched.at(-1).output_path, "t/ai_burned_b1.mp4");
  assert.equal(dispatched.at(-1).upload_id, "up1");
  assertNoPrivateLink(dispatched.at(-1));
});

test("retry refuses a burn job that didn't fail", async () => {
  const db = fakeDb({ ai_clip_burn_jobs: () => ({ data: { id: "b1", team_id: "t", status: "done" }, error: null }) });
  const route = load("src/app/api/ai-clips/burn/[id]/retry/route.ts", routeMocks(db, []), { env: { GITHUB_PAT: "pat" } });
  const res = await route.exports.POST(new Request("https://x", { method: "POST" }), { params: Promise.resolve({ id: "b1" }) });
  assert.equal(res.status, 409);
});

// ── Final-review fixes ───────────────────────────────────────────────────────

function retryDb({ claimed = true, jobStatus = "failed", jobUpdatedAt = new Date().toISOString() } = {}) {
  return fakeDb({
    ai_clip_burn_jobs: (q) => q.ops.includes("insert") ? { data: null, error: null }
      : { data: { id: "b1", team_id: "t", source_job_id: "j", clip_index: 0, source_clip_path: "t/src.mp4",
          subtitle_data: [], subtitle_style: {}, mode: "portrait_auto", status: jobStatus,
          created_at: jobUpdatedAt, updated_at: jobUpdatedAt }, error: null },
    uploads: (q) => {
      if (q.ops.includes("update")) return { data: claimed ? {id:"up1"} : null, error: null };
      if (eqArg(q, "render_job_id") === "b1") return { data: { id: "up1", file_path: "t/ai_burned_b1.mp4" }, error: null };
      return { data: { bucket: "clips" }, error: null };
    },
    scheduled_posts: () => ({ data: null, error: null }),
    ai_clip_jobs: () => ({ data: { result_titles: ["Hello"] }, error: null }),
  });
}
const loadRetry = (db) => load("src/app/api/ai-clips/burn/[id]/retry/route.ts", routeMocks(db, []), { env: { GITHUB_PAT: "pat" } });
const retryReq = () => new Request("https://x", { method: "POST" });

test("Review #2: retry brings back posts that failed only because the captions failed", async () => {
  const db = retryDb();
  const res = await loadRetry(db).exports.POST(retryReq(), { params: Promise.resolve({ id: "b1" }) });
  assert.equal(res.status, 200);
  const revive = db.queries.find((q) => q.table === "scheduled_posts" && q.ops.includes("update"));
  assert.ok(revive, "failed posts on this upload are revived");
  assert.equal(revive.payload.status, "scheduled");
  assert.equal(eqArg(revive, "upload_id"), "up1");
  assert.equal(eqArg(revive, "status"), "failed");
  assert.equal(eqArg(revive, "last_error"), renderGateModule.RENDER_FAILED_MESSAGE, "only caption failures, not other errors");
});

test("Phase 0: the retry revives posts of this team only", async () => {
  const db = retryDb();
  await loadRetry(db).exports.POST(retryReq(), { params: Promise.resolve({ id: "b1" }) });
  const revive = db.queries.find((q) => q.table === "scheduled_posts" && q.ops.includes("update"));
  assert.equal(eqArg(revive, "team_id"), "t");
  assert.equal(eqArg(revive, "upload_id"), "up1");
});

test("Review #1: a render stuck past the timeout can be retried (cancelled/timed-out runs never mark failed)", async () => {
  const old = new Date(Date.now() - renderGateModule.RENDER_TIMEOUT_MS - 60_000).toISOString();
  const res = await loadRetry(retryDb({ jobStatus: "burning", jobUpdatedAt: old })).exports.POST(retryReq(), { params: Promise.resolve({ id: "b1" }) });
  assert.equal(res.status, 200);
  const fresh = await loadRetry(retryDb({ jobStatus: "burning" })).exports.POST(retryReq(), { params: Promise.resolve({ id: "b1" }) });
  assert.equal(fresh.status, 409, "a render still within its window can't be retried");
});

test("Review #3: the burn status reports the captioned thumbnail once done, so later posts get it", async () => {
  const db = fakeDb({
    ai_clip_burn_jobs: () => ({ data: { id: "b1", status: "done", result_upload_id: "up1", error: null,
      created_at: "x", updated_at: "x", progress_stage: "uploading", progress_pct: 100 }, error: null }),
  });
  db.storage.from = () => ({ list: async (dir, opts) => ({ data: dir === "t/thumbnails" && opts?.search === "ai_burned_b1.jpg" ? [{ name: "ai_burned_b1.jpg" }] : [], error: null }) });
  const route = load("src/app/api/ai-clips/burn/[id]/route.ts", { "next/server": nextServer, "@/lib/supabaseAdmin": { supabaseAdmin: db }, "@/lib/teamAuth": teamAuthOk });
  const body = await (await route.exports.GET(new Request("https://x"), { params: Promise.resolve({ id: "b1" }) })).json();
  assert.equal(body.job.thumbnail_path, "t/thumbnails/ai_burned_b1.jpg");
});

test("Review #4: the due-post query leaves out posts whose upload is still rendering", async () => {
  const db = fakeDb({
    uploads: (q) => eqArg(q, "render_status") === "rendering" ? { data: [{ id: "busy" }], error: null } : { data: null, error: null },
    scheduled_posts: () => ({ data: [], error: null }),
  });
  await loadWorker(db).exports.GET(workerReq());
  const due = db.queries.find((q) => q.table === "scheduled_posts" && q.ops.includes("lte") && !q.payload);
  const or = due.args.find(([op]) => op === "or");
  assert.ok(or, "due query excludes rendering uploads");
  assert.equal(or[1], "upload_id.is.null,upload_id.not.in.(busy)", "and names posts without an upload, which 'not in' would drop");
});

// ── Minor fixes ──────────────────────────────────────────────────────────────

test("Minor: if Retry can't start the render, the slot and job are marked failed and the user gets a clear error", async () => {
  const db = retryDb();
  const mocks = routeMocks(db, []);
  mocks["@/lib/aiClipBurn"].dispatchBurnWorkflow = async () => { throw new Error("GitHub dispatch failed (500)"); };
  const route = load("src/app/api/ai-clips/burn/[id]/retry/route.ts", mocks, { env: { GITHUB_PAT: "pat" } });
  const res = await route.exports.POST(retryReq(), { params: Promise.resolve({ id: "b1" }) });
  const body = await res.json();
  assert.equal(body.ok, false);
  assert.match(body.error, /couldn't start/i);
  const uploadFailed = db.queries.filter((q) => q.table === "uploads" && q.ops.includes("update")).at(-1);
  assert.equal(uploadFailed.payload.render_status, "failed", "slot not left 'rendering'");
  const jobFailed = db.queries.filter((q) => q.table === "ai_clip_burn_jobs" && q.ops.includes("update")).at(-1);
  assert.equal(jobFailed?.payload.status, "failed", "new job not left pending");
});

test("burn-clip: needs an active plan, and stops at 20 renders at once for a team", async () => {
  const running = (n) => (q) => q.ops.includes("insert") ? { data: null, error: null } : { data: Array.from({ length: n }, (_, i) => ({ id: `b${i}` })), error: null };
  const attempt = async (teams, active) => {
    const db = fakeDb({
      teams,
      ai_clip_jobs: () => ({ data: { id: "j", team_id: "t", status: "done", result_upload_ids: ["src1"], result_subtitles: [[]] }, error: null }),
      uploads: () => ({ data: { file_path: "t/src.mp4", bucket: "clips" }, error: null }),
      ai_clip_burn_jobs: running(active),
    });
    const route = load("src/app/api/ai-clips/[id]/burn-clip/route.ts", routeMocks(db, []));
    const res = await route.exports.POST(new Request("https://x/api/ai-clips/j/burn-clip", { method: "POST",
      body: JSON.stringify({ clip_index: 0, mode: "portrait_auto" }) }), { params: Promise.resolve({ id: "j" }) });
    return { status: res.status, db };
  };
  assert.equal((await attempt(() => ({ data: { plan_status: "past_due" }, error: null }), 0)).status, 403);
  assert.equal((await attempt(() => ({ data:{plan:"creator", plan_status:"active"} }),0)).status,403);
  assert.equal((await attempt(activeTeam, 19)).status, 200, "all 10 clips of a job, and more, fit");
  const full = await attempt(activeTeam, 20);
  assert.equal(full.status, 429);
  assert.ok(!full.db.queries.some((q) => q.ops.includes("insert")));
  // Renders that died count for 20 minutes only.
  const since = full.db.queries.find((q) => q.ops.includes("gte")).args.find(([op]) => op === "gte")[2];
  assert.ok(Math.abs(Date.now() - Date.parse(since) - 20 * 60_000) < 60_000);
});

test("burn-clip: if the render can't start, the slot and job are marked failed and the user gets a clear error", async () => {
  const db = fakeDb({
    teams: activeTeam,
    ai_clip_jobs: () => ({ data: { id: "j", team_id: "t", status: "done", result_upload_ids: ["src1"], result_subtitles: [[]] }, error: null }),
    uploads: (q) => q.ops.includes("insert") ? { data: null, error: null } : { data: { file_path: "t/src.mp4", bucket: "clips" }, error: null },
    ai_clip_burn_jobs: () => ({ data: null, error: null }),
  });
  const mocks = routeMocks(db, []);
  mocks["@/lib/aiClipBurn"].dispatchBurnWorkflow = async () => { throw new Error("GITHUB_PAT not set."); };
  const route = load("src/app/api/ai-clips/[id]/burn-clip/route.ts", mocks);
  const res = await route.exports.POST(new Request("https://x/api/ai-clips/j/burn-clip", { method: "POST",
    body: JSON.stringify({ clip_index: 0, mode: "portrait_auto" }) }), { params: Promise.resolve({ id: "j" }) });
  assert.equal(res.status, 502);
  assert.match((await res.json()).error, /couldn't start/i);
  assert.equal(db.queries.filter((q) => q.table === "uploads" && q.ops.includes("update")).at(-1)?.payload.render_status, "failed");
  assert.equal(db.queries.filter((q) => q.table === "ai_clip_burn_jobs" && q.ops.includes("update")).at(-1)?.payload.status, "failed");
});

test("Minor: if the render state can't be read, the worker waits instead of publishing", async () => {
  const db = fakeDb({
    scheduled_posts: (q) => {
      if (q.ops.includes("lte") && !q.payload) {
        return { data: [{ id: "p1", user_id: "u", team_id: "t", upload_id: "up1", provider: "youtube", status: "scheduled",
          platform_account_id: "a1", title: "T", description: "", group_id: null }], error: null };
      }
      return { data: [], error: null };
    },
    uploads: () => ({ data: null, error: { message: "connection reset" } }),
    notification_preferences: () => ({ data: null, error: null }),
  });
  const body = await (await loadWorker(db).exports.GET(workerReq())).json();
  assert.equal(body.results[0]?.reason, "waiting_for_render");
  assert.ok(!db.queries.some((q) => q.payload?.status === "posting"), "not claimed");
});

test("Minor: the caption-failure message points at Retry", () => {
  assert.match(renderGateModule.RENDER_FAILED_MESSAGE, /Retry/);
});

test("a second retry cannot replace a new render or revive posts twice", async () => {
  const db=retryDb({claimed:false});
  const dispatched=[];
  const route=load("src/app/api/ai-clips/burn/[id]/retry/route.ts",routeMocks(db,dispatched),{env:{GITHUB_PAT:"pat"}});
  const res=await route.exports.POST(retryReq(),{params:{id:"b1"}});
  assert.equal(res.status,409);
  const claim=db.queries.find(q=>q.table==="uploads" && q.ops.includes("update"));
  assert.equal(eqArg(claim,"render_job_id"),"b1");
  assert.equal(eqArg(claim,"team_id"),"t");
  assert.ok(claim.ops.includes("in"));
  // Approval must be checked before claiming the upload. A lost claim
  // permits precisely this read and no change to any scheduled post.
  const posts=db.queries.filter(q=>q.table==="scheduled_posts");
  assert.equal(posts.length,1);
  assert.deepEqual(posts[0].ops,["select","eq","eq","eq","eq"]);
  assert.equal(posts[0].payload,null);
  assert.equal(eqArg(posts[0],"team_id"),"t");
  assert.equal(eqArg(posts[0],"upload_id"),"up1");
  assert.ok(db.queries.indexOf(posts[0])<db.queries.indexOf(claim));
  assert.equal(dispatched.length,0);
});

test("rendering refuses an index that no longer identifies the selected video",async()=>{
  const db=fakeDb({
    teams:activeTeam,
    ai_clip_jobs:()=>({data:{id:"j",team_id:"t",status:"cutting",result_upload_ids:["new"],result_subtitles:[[]]}}),
  });
  const dispatched=[];
  const route=load("src/app/api/ai-clips/[id]/burn-clip/route.ts",routeMocks(db,dispatched));
  const res=await route.exports.POST(new Request("https://x",{method:"POST",
    body:JSON.stringify({clip_index:0,source_upload_id:"old",mode:"portrait_blur"})}),{params:{id:"j"}});
  assert.equal(res.status,409);
  assert.equal(dispatched.length,0);
  assert.ok(!db.queries.some(q=>q.ops.includes("insert")));
});
