// Run: node --test scripts/test-mark-posted.mjs
// After a platform accepts a post, the worker writes status "posted". That write's error used to be
// ignored: if it failed, the row stayed "posting", the 15-minute sweep failed it with "Please
// retry", and a Retry posted the video twice. These tests load the real worker route with a mocked
// database, email and platform uploaders; any unmocked import or network call fails the test.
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

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const renderGateModule = await import("../src/lib/renderGate.ts");

/** Chainable Supabase stand-in: records every query and answers from `responses[table](q)`. */
function fakeDb(responses) {
  const queries = [];
  return {
    queries,
    storage: { from: () => ({ remove: async () => ({ data: null, error: null }) }) },
    auth: { admin: { getUserById: async () => ({ data: { user: { email: "user@example.invalid" } } }) } },
    from(table) {
      const q = { table, ops: [], args: [], payload: null };
      queries.push(q);
      const answer = () => {
        const r = responses[table]?.(q) ?? { data: null, error: null };
        // The worker's "uploads still rendering" list
        const isRenderingList = table === "uploads" && q.args.some(([op, c, v]) => op === "eq" && c === "render_status" && v === "rendering");
        return isRenderingList && !Array.isArray(r.data) ? { data: [], error: null } : r;
      };
      const chain = new Proxy({}, {
        get(_, prop) {
          if (prop === "then") return (resolve, reject) => Promise.resolve(answer()).then(resolve, reject);
          return (...args) => {
            q.ops.push(prop);
            q.args.push([prop, ...args]);
            if (prop === "update" || prop === "insert" || prop === "upsert") q.payload = args[0];
            return chain;
          };
        },
      });
      return chain;
    },
  };
}

const has = (q, op, col, v) => q.args.some(([o, c, val]) => o === op && c === col && (v === undefined || val === v));

function loadWorker(db, extraMocks = {}) {
  const emails = [];
  const logs = [];
  const delays = [];
  const record = (kind) => async (...args) => { emails.push({ kind, args }); };
  const relative = "src/app/api/worker/run-scheduled/route.ts";
  const mocks = {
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
    "@/lib/email": {
      sendPostSuccessEmail: record("success"), sendPostFailedEmail: record("failed"),
      sendReconnectEmail: record("reconnect"), sendGroupSummaryEmail: record("group"),
    },
    "@/lib/postOptions": { blueskyExtras: () => ({}), tiktokPostInfoExtras: () => ({}), youtubeExtras: () => ({}), instagramContainerExtras: () => ({}), pinterestExtras: () => ({}), xExtras: () => ({}), linkedinExtras: () => ({}), hasCoverFrame: () => false },
    "@/lib/blueskyUpload": {
      BLUESKY_DIRECT_UPLOAD_MAX_BYTES: 50 * 1000 * 1000,
      uploadToBluesky: async () => ({ uri: "at://did:plc:me/app.bsky.feed.post/new", accessJwt: "a", refreshJwt: "r" }),
      checkBlueskyVideoJob: async () => ({ status: "done", blob: { $type: "blob" } }),
      publishBlueskyVideoPost: async () => ({ uri: "at://did:plc:me/app.bsky.feed.post/vid", accessJwt: "a", refreshJwt: "r" }),
    },
    "@/lib/renderGate": renderGateModule,
    ...extraMocks,
  };
  const compiled = ts.transpileModule(fs.readFileSync(path.join(root, relative), "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 }, fileName: relative,
  }).outputText;
  const exports = {};
  const context = vm.createContext({
    exports, URL, URLSearchParams, Request, Response, Headers, Promise, Buffer, Uint8Array, Date, JSON, Math, String, Error,
    process: { env: { WORKER_SECRET: "s" } },
    console: { error: (...a) => logs.push(a.join(" ")), warn() {}, log() {} },
    // Retry delays run instantly; the requested lengths are recorded.
    // The long ones are time limits, which nothing here reaches.
    setTimeout: (fn, ms) => { if (ms >= 10_000) return 0; delays.push(ms); fn(); return 0; },
    clearTimeout: () => {},
    require(specifier) {
      if (Object.hasOwn(mocks, specifier)) return mocks[specifier];
      if (specifier === "@/lib/groupSummary") return groupSummary;
      if (specifier === "@/lib/ownership") return ownership;
      if (Object.hasOwn(plainModules, specifier)) return plainModules[specifier];
      if (specifier === "@/lib/workerSecret") return { getWorkerSecret: () => "s", getCronSecret: () => "" };
      throw new Error(`Unmocked import blocked: ${specifier}`);
    },
    async fetch(url) { throw new Error(`Unmocked network call blocked: ${url}`); },
  });
  new vm.Script(compiled, { filename: relative }).runInContext(context, { timeout: 30000 });
  return { exports, emails, logs, delays };
}

const run = (worker) => worker.exports.GET(new Request("https://clipdash.test/api/worker/run-scheduled?token=s"));

/** A due 20 MB Bluesky video (posts directly in this run). `postedWrite(n)` answers the n-th "posted" write. */
function duePostDb(postedWrite) {
  let postedWrites = 0;
  return fakeDb({
    scheduled_posts: (q) => {
      if (q.ops.includes("lte") && !q.payload) {
        return { data: [{ id: "p1", user_id: "u", team_id: "t", upload_id: "up1", provider: "bluesky", status: "scheduled",
          platform_account_id: "acct-1", title: "Hello", description: "", bluesky_settings: {}, group_id: null }], error: null };
      }
      if (q.payload?.status === "posting" && has(q, "in", "status")) return { data: [{ id: "p1" }], error: null };
      if (q.payload?.status === "posted") return postedWrite(++postedWrites);
      return { data: [], error: null };
    },
    uploads: () => ({ data: { id: "up1", bucket: "clips", file_path: "u/clip.mp4", file_size: 20 * 1000 * 1000 }, error: null }),
    platform_accounts: () => ({ data: { id: "acct-1", access_token: "a", refresh_token: "r", platform_user_id: "did:plc:me", team_id: "t", user_id: "u" }, error: null }),
    notification_preferences: () => ({ data: null, error: null }),
  });
}

const dbDown = { data: null, error: { message: "connection terminated unexpectedly" } };
const postedWrites = (db) => db.queries.filter((q) => q.table === "scheduled_posts" && q.payload?.status === "posted");
const failedWrites = (db) => db.queries.filter((q) => q.table === "scheduled_posts" && q.payload?.status === "failed" && has(q, "eq", "id"));

test("a posted write that succeeds first time behaves as before: one write, success email, no waits", async () => {
  const db = duePostDb(() => ({ data: null, error: null }));
  const worker = loadWorker(db);
  const res = await run(worker);
  assert.equal(res.status, 200);
  assert.equal(postedWrites(db).length, 1);
  assert.equal(postedWrites(db)[0].payload.platform_post_id, "at://did:plc:me/app.bsky.feed.post/new");
  assert.deepEqual(worker.delays, []);
  assert.deepEqual(worker.emails.map((e) => e.kind), ["success"]);
  assert.equal(failedWrites(db).length, 0);
});

test("a posted write that fails briefly is retried and the post ends up posted", async () => {
  const db = duePostDb((n) => (n < 3 ? dbDown : { data: null, error: null }));
  const worker = loadWorker(db);
  await run(worker);
  assert.equal(postedWrites(db).length, 3);
  assert.deepEqual(worker.emails.map((e) => e.kind), ["success"]);
  assert.equal(failedWrites(db).length, 0, "never marked failed");
});

test("a posted write that keeps failing never marks the post failed or emails, and parks it for the sweep", async () => {
  const db = duePostDb(() => dbDown);
  const worker = loadWorker(db);
  const res = await run(worker);
  assert.equal(res.status, 200);
  assert.ok(postedWrites(db).length >= 3, "retried");
  const totalWait = worker.delays.reduce((a, b) => a + b, 0);
  assert.ok(totalWait > 0 && totalWait <= 3000, `retries are bounded to a few seconds (waited ${totalWait} ms)`);
  assert.equal(failedWrites(db).length, 0, "the failure path did not run");
  assert.deepEqual(worker.emails, [], "no failure email, and no success email for a row that isn't saved");
  const log = worker.logs.find((l) => l.includes("[mark-posted-failed]"));
  assert.ok(log, "tagged log line");
  assert.match(log, /post=p1/);
  assert.match(log, /platform_post_id=at:\/\/did:plc:me\/app\.bsky\.feed\.post\/new/);
  const parked = db.queries.find((q) => q.table === "scheduled_posts" && q.payload?.last_error && /may have been published/.test(q.payload.last_error));
  assert.ok(parked, "best-effort write records the platform post id for the sweep");
  assert.equal(parked.payload.status, "posting", "stays in posting");
  assert.equal(parked.payload.platform_post_id, "at://did:plc:me/app.bsky.feed.post/new");
  assert.ok(has(parked, "eq", "status", "posting"), "only touches a row that is still posting");
  const body = await res.json();
  assert.ok(!body.results.some((r) => r.ok === false), "not reported as a failed post");
});

test("the sweep fails a parked row with the 'check the platform before retrying' message", async () => {
  const db = fakeDb({
    scheduled_posts: (q) => {
      if (q.payload?.status === "failed" && has(q, "eq", "last_error")) {
        return { data: [{ id: "p9", user_id: "u", provider: "instagram", group_id: null, title: "T" }], error: null };
      }
      return { data: [], error: null };
    },
    notification_preferences: () => ({ data: null, error: null }),
  });
  const worker = loadWorker(db);
  await run(worker);
  const sweepParked = db.queries.find((q) => q.payload?.status === "failed" && has(q, "eq", "last_error"));
  assert.ok(has(sweepParked, "eq", "status", "posting"));
  assert.ok(sweepParked.args.some(([op, col]) => op === "lt" && col === "ig_container_created_at"), "same 15-minute age rule");
  const failedEmail = worker.emails.find((e) => e.kind === "failed");
  assert.match(failedEmail.args[3], /may have been published/);
  assert.match(failedEmail.args[3], /[Cc]heck the platform before retrying/);
  // The ordinary sweep still runs for everything else
  const generic = db.queries.find((q) => q.payload?.status === "failed" && /stopped before it finished/.test(q.payload.last_error ?? ""));
  assert.ok(generic);
});

/** One ig_processing row for `provider`; `postedWrite` answers every "posted" write. */
function processingDb(row, postedWrite) {
  return fakeDb({
    scheduled_posts: (q) => {
      if (has(q, "eq", "status", "ig_processing") && q.ops.includes("select") && !q.payload) {
        return { data: [{ id: "p2", user_id: "u", team_id: "t", upload_id: null, ig_container_created_at: new Date().toISOString(),
          bluesky_settings: {}, title: "Hello", description: "", group_id: null, platform_account_id: "acct-1", ...row }], error: null };
      }
      // Taking the row for publishing: it is still in ig_processing.
      if (q.payload?.status === "posting" && has(q, "eq", "status", "ig_processing")) return { data: [{ id: "p2" }], error: null };
      if (q.payload?.status === "posted") return postedWrite();
      return { data: [], error: null };
    },
    platform_accounts: () => ({ data: { id: "acct-1", access_token: "a", refresh_token: "r", platform_user_id: "did:plc:me", ig_user_id: "178", team_id: "t", user_id: "u" }, error: null }),
    notification_preferences: () => ({ data: null, error: null }),
  });
}

test("processing pass: a published Bluesky video whose save fails is parked, not republished or failed", async () => {
  const db = processingDb({ provider: "bluesky", ig_container_id: "job-1" }, () => dbDown);
  const worker = loadWorker(db);
  await run(worker);
  assert.equal(failedWrites(db).length, 0);
  assert.deepEqual(worker.emails, []);
  // Moved out of ig_processing before publishing, so no other run can publish it too...
  const marked = db.queries.filter((q) => q.payload?.last_error && /may have been published/.test(q.payload.last_error));
  assert.equal(marked[0]?.payload.status, "posting", "moved out of ig_processing so the next run can't publish it again");
  assert.ok(has(marked[0], "eq", "status", "ig_processing"));
  // ...and then parked there with its id for the sweep.
  const parked = marked.at(-1);
  assert.equal(parked.payload.status, "posting");
  assert.ok(has(parked, "eq", "status", "posting"));
  assert.equal(parked.payload.platform_post_id, "at://did:plc:me/app.bsky.feed.post/vid");
});

test("processing pass: a published Instagram Reel whose save fails is parked with its id", async () => {
  const db = processingDb({ provider: "instagram", ig_container_id: "c-1" }, () => dbDown);
  const worker = loadWorker(db, {
    "@/lib/instagramUpload": {
      checkAndPublishInstagramContainer: async () => ({ status: "posted", instagramMediaId: "1789", permalink: "https://www.instagram.com/reel/x/" }),
    },
  });
  await run(worker);
  assert.equal(failedWrites(db).length, 0);
  assert.deepEqual(worker.emails, []);
  const parked = db.queries.find((q) => q.payload?.last_error && /may have been published/.test(q.payload.last_error));
  assert.equal(parked?.payload.platform_post_id, "https://www.instagram.com/reel/x/");
});

test("processing pass: a finished YouTube Short whose save fails stays in processing for the next run to re-check", async () => {
  const db = processingDb({ provider: "youtube", ig_container_id: "yt-1" }, () => dbDown);
  const worker = loadWorker(db, {
    "@/lib/youtube": {
      getYouTubeOAuthClient: async () => ({}),
      getYouTubeApi: () => ({ videos: { list: async () => ({ data: { items: [{ processingDetails: { processingStatus: "succeeded" }, status: { privacyStatus: "public" } }] } }) } }),
    },
  });
  await run(worker);
  assert.ok(postedWrites(db).length >= 3, "retried");
  assert.equal(failedWrites(db).length, 0);
  assert.deepEqual(worker.emails, []);
  assert.ok(!db.queries.some((q) => q.payload?.last_error && /may have been published/.test(q.payload.last_error)), "not parked: re-checking YouTube is harmless");
  assert.ok(worker.logs.some((l) => l.includes("[mark-posted-failed] post=p2 platform_post_id=yt-1")));
});

test("processing pass: a successful save behaves as before (posted, success email)", async () => {
  const db = processingDb({ provider: "bluesky", ig_container_id: "job-1" }, () => ({ data: null, error: null }));
  const worker = loadWorker(db);
  await run(worker);
  assert.equal(postedWrites(db).length, 1);
  assert.deepEqual(worker.delays, []);
  assert.deepEqual(worker.emails.map((e) => e.kind), ["success"]);
});
