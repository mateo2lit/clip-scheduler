// Run: node --test scripts/test-video-job-limits.mjs
// Video jobs share one pool of runners: a team has a limited number on the go, a dead job never
// blocks it for good, and the public workflow inputs carry the job id only.
import test from "node:test";
import assert from "node:assert/strict";
import * as jobs from "../src/lib/activeJobs.ts";
import * as hosts from "../src/lib/blockedImportHosts.ts";
import { loadModule, fakeDb, nextServer, teamAuthAs } from "./harness.mjs";

const env = { GITHUB_PAT: "pat", GITHUB_REPO: "owner/repo" };
const rows = (n) => Array.from({ length: n }, (_, i) => ({ id: `j${i}` }));
const isInsert = (q) => q.ops.includes("insert");

function setup(table, running) {
  const db = fakeDb({
    teams: () => ({ data: { plan: "creator", plan_status: "active" }, error: null }),
    uploads: (q) => ({ data: q.ops.includes("single") ? { id: "up1", file_path: "t/private-name.mp4" } : [], error: null }),
    [table]: (q) => (isInsert(q) ? { data: { id: "job-1" }, error: null } : { data: running, error: null }),
  });
  const mocks = {
    "next/server": nextServer, "@/lib/supabaseAdmin": { supabaseAdmin: db },
    "@/lib/teamAuth": teamAuthAs({ teamId: "t", userId: "u", role: "member" }),
    "@/lib/storageLimits": { storageLimitBytes: () => 1e12 }, "@/lib/activeJobs": jobs,
  };
  return { db, mocks };
}
const post = (route, body) => route.exports.POST(new Request("https://x", { method: "POST", body: JSON.stringify(body) }));

async function convert(running, network = [{ status: 204 }]) {
  const { db, mocks } = setup("vertical_conversions", running);
  const route = loadModule("src/app/api/conversions/route.ts", mocks, { env, network });
  const res = await post(route, { upload_id: "up1", style: "crop" });
  return { status: res.status, body: await res.json(), db, route };
}
async function importLink(running) {
  const { db, mocks } = setup("import_jobs", running);
  const route = loadModule("src/app/api/imports/route.ts", { ...mocks, "@/lib/blockedImportHosts": hosts, "@/lib/kickProxySignature": {} },
    { env, network: [{ status: 204 }] });
  const res = await post(route, { url: "https://clips.twitch.tv/Abc" });
  return { status: res.status, body: await res.json(), db, route };
}
async function importCloud(running) {
  const { db, mocks } = setup("import_jobs", running);
  const verified = [];
  const route = loadModule("src/app/api/imports/cloud/route.ts", { ...mocks, "@/lib/cloudImport": {
    parseCloudImportRequest: () => ({ ok: true, value: { source: "gdrive" } }),
    verifyCloudFile: async () => { verified.push(1); return { ok: true, value: { name: "a.mp4", size: 1, fileId: "f" } }; },
    cloudImportSizeError: () => null, titleFromFileName: (n) => n, secretFor: () => "s", dispatchCloudImportWorkflow: async () => {},
  } }, { env });
  const res = await post(route, {});
  return { status: res.status, body: await res.json(), db, route, verified };
}

test("a conversion sends the public workflow the job id and nothing else", async () => {
  const out = await convert([]);
  assert.equal(out.status, 200);
  const sent = JSON.parse(out.route.requests[0].options.body);
  assert.deepEqual(sent, { ref: "main", inputs: { job_id: "job-1" } });
  const row = out.db.queries.find((q) => q.table === "vertical_conversions" && isInsert(q)).payload;
  assert.deepEqual({ ...row }, { team_id: "t", user_id: "u", source_upload_id: "up1", style: "crop", status: "pending" }, "the runner reads the rest here");
});

test("a conversion that couldn't be started is marked failed and doesn't show GitHub's answer", async () => {
  const out = await convert([], [{ status: 422, body: { message: "Required input missing" } }]);
  assert.equal(out.status, 500);
  assert.doesNotMatch(out.body.error, /GitHub|input/i);
  const update = out.db.queries.find((q) => q.ops.includes("update"));
  assert.equal(update.payload.status, "failed");
});

test("at the limit a new job is refused before anything is stored or started; just under it goes through", async () => {
  for (const [name, run, max] of [
    ["conversion", convert, jobs.MAX_ACTIVE_JOBS.vertical_conversions],
    ["link import", importLink, jobs.MAX_ACTIVE_JOBS.import_jobs],
    ["cloud import", importCloud, jobs.MAX_ACTIVE_JOBS.import_jobs],
  ]) {
    const full = await run(rows(max));
    assert.equal(full.status, 429, name);
    assert.match(full.body.error, new RegExp(`already have ${max} .* running`));
    assert.equal(full.db.queries.some(isInsert), false, name);
    assert.equal(full.route.requests.length, 0, name);
    const almost = await run(rows(max - 1));
    assert.equal(almost.status, 200, `${name}: ${JSON.stringify(almost.body)}`);
  }
});

test("only recent, unfinished jobs of the same team are counted, and a failed count refuses nobody", async () => {
  const db = fakeDb({ import_jobs: () => ({ data: null, error: { message: "timeout" } }) });
  const quiet = console.error; console.error = () => {};
  try { assert.equal(await jobs.atActiveJobLimit(db, "import_jobs", "t"), false); } finally { console.error = quiet; }
  const args = db.queries[0].args;
  assert.deepEqual(args.find(([op]) => op === "eq"), ["eq", "team_id", "t"]);
  assert.deepEqual(args.find(([op]) => op === "not"), ["not", "status", "in", "(done,failed)"]);
  const [, column, since] = args.find(([op]) => op === "gte");
  assert.equal(column, "created_at");
  assert.ok(Math.abs(Date.now() - Date.parse(since) - 3_600_000) < 60_000);
});

/** A database that really keeps the rows, with a pause before each answer so requests overlap. */
function sharedDb(table) {
  const rows = [];
  let seq = 0;
  const pause = () => new Promise((r) => setTimeout(r, 2));
  const other = { teams: { plan: "creator", plan_status: "active" }, ai_clip_jobs: { id: "src", team_id: "t", status: "done", result_upload_ids: ["u1"], result_subtitles: [[]] } };
  const run = async (name, calls) => {
    await pause();
    const has = (op) => calls.find(([o]) => o === op);
    if (name !== table) {
      if (name === "uploads" && !has("single")) return { data: [], error: null };
      return { data: other[name] ?? { id: "up1", file_path: "t/a.mp4", bucket: "clips" }, error: null };
    }
    const id = calls.find(([o, c]) => o === "eq" && c === "id")?.[2];
    if (has("insert")) {
      const n = seq++;
      const row = { id: `job-${n}`, created_at: new Date(Date.now() + n).toISOString(), ...has("insert")[1] };
      rows.push(row);
      return { data: { id: row.id }, error: null };
    }
    if (has("update")) { Object.assign(rows.find((r) => r.id === id) ?? {}, has("update")[1]); return { data: null, error: null }; }
    const active = rows.filter((r) => !["done", "failed"].includes(r.status));
    if (has("order")) active.sort((a, b) => a.created_at.localeCompare(b.created_at) || a.id.localeCompare(b.id));
    return { data: active.slice(0, has("limit")?.[1]).map(({ id }) => ({ id })), error: null };
  };
  return {
    rows,
    storage: { from: () => ({ createSignedUrl: async () => ({ data: { signedUrl: "s" }, error: null }) }) },
    from(name) {
      const calls = [];
      const chain = new Proxy({}, { get: (_, op) => op === "then"
        ? (resolve, reject) => run(name, calls).then(resolve, reject)
        : (...args) => { calls.push([op, ...args]); return chain; } });
      return chain;
    },
  };
}

test("requests sent at the same moment can't pass the limit together", async () => {
  const started = [];
  const workers = {
    "@/lib/cloudImport": {
      parseCloudImportRequest: () => ({ ok: true, value: { source: "gdrive" } }), verifyCloudFile: async () => ({ ok: true, value: { name: "a.mp4", size: 1, fileId: "f" } }),
      cloudImportSizeError: () => null, titleFromFileName: (n) => n, secretFor: () => "s", dispatchCloudImportWorkflow: async (id) => { started.push(id); },
    },
    "@/lib/aiClipBurn": { BURN_MODES: ["landscape"], dispatchBurnWorkflow: async (i) => { started.push(i.burn_job_id); } },
    "@/lib/blockedImportHosts": hosts, "@/lib/kickProxySignature": {}, "@/lib/storageLimits": { storageLimitBytes: () => 1e12 },
  };
  for (const [file, table, body] of [
    ["imports", "import_jobs", { url: "https://clips.twitch.tv/Abc" }],
    ["imports/cloud", "import_jobs", {}],
    ["conversions", "vertical_conversions", { upload_id: "up1" }],
    ["ai-clips/[id]/burn-clip", "ai_clip_burn_jobs", { clip_index: 0 }],
  ]) {
    started.length = 0;
    const db = sharedDb(table);
    const max = jobs.MAX_ACTIVE_JOBS[table];
    const route = loadModule(`src/app/api/${file}/route.ts`, {
      "next/server": nextServer, "@/lib/supabaseAdmin": { supabaseAdmin: db }, "@/lib/activeJobs": jobs,
      "@/lib/teamAuth": teamAuthAs({ teamId: "t", userId: "u", role: "member" }), ...workers,
    }, { env, network: Array.from({ length: 50 }, () => ({ status: 204, inspect: (_u, o) => started.push(JSON.parse(o.body).inputs.job_id) })) });
    const replies = await Promise.all(Array.from({ length: 50 }, () =>
      route.exports.POST(new Request("https://x", { method: "POST", body: JSON.stringify(body) }), { params: Promise.resolve({ id: "src" }) })));
    const accepted = replies.filter((r) => r.status === 200).length;
    assert.equal(accepted, max, `${file} accepted`);
    assert.equal(started.length, max, `${file} started`);
    const refused = replies.filter((r) => r.status !== 200);
    assert.ok(refused.every((r) => r.status === 429), file);
    assert.equal((await refused[0].json()).error, jobs.ACTIVE_JOB_LIMIT_MESSAGE[table]);
    const failed = db.rows.filter((r) => r.status === "failed");
    assert.equal(db.rows.length - failed.length, max, `${file}: the rest don't stay open`);
    assert.ok(failed.every((r) => r.error === jobs.ACTIVE_JOB_LIMIT_MESSAGE[table]));
  }
});

test("when the stored-link table can't be written, the import is closed and says what to do instead", async () => {
  const missing = { data: null, error: { code: "PGRST205", message: "Could not find the table" } };
  const { db, mocks } = setup("import_jobs", []);
  const from = db.from;
  db.from = (t) => from(t === "import_job_secrets" ? "secrets_missing" : t);
  const answers = fakeDb({ secrets_missing: (q) => (isInsert(q) ? missing : { data: null, error: null }) });
  const dbFrom = db.from;
  db.from = (t) => (t === "import_job_secrets" ? answers.from("secrets_missing") : dbFrom(t));
  const closed = () => db.queries.filter((q) => q.table === "import_jobs" && q.ops.includes("update")).at(-1).payload;

  const link = loadModule("src/app/api/imports/route.ts", { ...mocks, "@/lib/blockedImportHosts": hosts,
    "@/lib/kickProxySignature": { signKickVideoProxyUrl: (_s, u) => u } },
    { env, network: [{ body: { ok: true, clip_url: "https://clips.kick.com/v.mp4" } }] });
  const kick = await post(link, { url: "https://kick.com/s/clips/clip_1" });
  assert.equal(kick.status, 503);
  assert.match((await kick.json()).error, /Kick imports aren't working right now\. Download the clip/);
  assert.equal(closed().status, "failed");
  assert.match(closed().error, /Kick imports/);
  assert.equal(link.requests.length, 1, "nothing was started");
});

test("a burn job that died is closed, so it can't block the team's next one", async () => {
  const { db, mocks } = setup("overlay_burn_jobs", []);
  const route = loadModule("src/app/api/overlay-burn/route.ts", { ...mocks, "@/lib/ownership": { isOwnStoragePath: () => true } },
    { env, network: [{ status: 204 }] });
  assert.equal((await post(route, { sourceUploadId: "up1", overlayConfig: {} })).status, 200);
  const own = db.queries.filter((q) => q.table === "overlay_burn_jobs");
  const [close, check] = own;
  assert.equal(close.payload.status, "failed");
  assert.ok(close.payload.error);
  assert.deepEqual(close.args.find(([op]) => op === "eq"), ["eq", "team_id", "t"]);
  assert.deepEqual([...close.args.find(([op]) => op === "in")[2]], ["pending", "transcribing", "burning"]);
  const [, column, before] = close.args.find(([op]) => op === "lt");
  assert.equal(column, "updated_at");
  const minutes = (Date.now() - Date.parse(before)) / 60_000;
  assert.ok(minutes > 40 && minutes < 50, "longer than a job can run");
  assert.ok(check.ops.includes("limit"), "closing comes before the running-job check");
});

test("a video deleted while its job is being created: the job is closed and nothing starts", async () => {
  for (const [file, table, body] of [
    ["conversions", "vertical_conversions", { upload_id: "up1" }],
    ["overlay-burn", "overlay_burn_jobs", { sourceUploadId: "up1", overlayConfig: {} }],
    ["ai-clips/[id]/burn-clip", "ai_clip_burn_jobs", { clip_index: 0 }],
  ]) {
    for (const second of ["deleted", "still there", "unreadable"]) {
      const started = [];
      const answers = {
        teams: () => ({ data: { plan: "creator", plan_status: "active" }, error: null }),
        ai_clip_jobs: () => ({ data: { id: "src", team_id: "t", status: "done", result_upload_ids: ["up1"], result_subtitles: [[]] }, error: null }),
        "storage:createSignedUrl": () => ({ data: { signedUrl: "s" }, error: null }),
        // The first look finds the video; the deletion marks it just before the job is stored.
        uploads: (q) => {
          if (isInsert(q)) return { data: null, error: null };
          if (q.ops.includes("maybeSingle")) {
            assert.ok(db.queries.some((x) => x.table === table && isInsert(x)), "the second look comes after the job is stored");
            assert.deepEqual(q.args.filter(([op]) => op === "eq"), [["eq", "id", "up1"], ["eq", "team_id", "t"]]);
            return second === "unreadable" ? { data: null, error: { message: "timeout" } } : { data: { storage_deleted: second === "deleted" }, error: null };
          }
          return { data: q.ops.includes("single") ? { id: "up1", file_path: "t/a.mp4", bucket: "clips", storage_deleted: false } : [], error: null };
        },
        [table]: (q) => (isInsert(q) ? { data: { id: "job-1" }, error: null } : { data: [], error: null }),
      };
      const db = fakeDb(answers);
      const route = loadModule(`src/app/api/${file}/route.ts`, {
        "next/server": nextServer, "@/lib/supabaseAdmin": { supabaseAdmin: db }, "@/lib/activeJobs": jobs,
        "@/lib/teamAuth": teamAuthAs({ teamId: "t", userId: "u", role: "member" }),
        "@/lib/storageLimits": { storageLimitBytes: () => 1e12 }, "@/lib/ownership": { isOwnStoragePath: () => true },
        "@/lib/aiClipBurn": { BURN_MODES: ["landscape"], dispatchBurnWorkflow: async () => { started.push(1); } },
      }, { env, network: [{ status: 204, inspect: () => started.push(1) }] });
      const quiet = console.error; console.error = () => {};
      let res;
      try {
        res = await route.exports.POST(new Request("https://x", { method: "POST", body: JSON.stringify(body) }), { params: Promise.resolve({ id: "src" }) });
      } finally { console.error = quiet; }
      const name = `${file}, ${second}`;
      const closed = db.queries.filter((q) => q.table === table && q.ops.includes("update") && q.args.some(([op, c]) => op === "eq" && c === "id"));
      if (second !== "deleted") {
        assert.equal(res.status, 200, name);
        assert.equal(started.length, 1, name);
        assert.equal(closed.length, 0, name);
        continue;
      }
      assert.equal(res.status, 410, name);
      assert.equal((await res.json()).code, "file_removed", name);
      assert.equal(started.length, 0, name);
      assert.deepEqual(closed.map((q) => q.payload.status), ["failed"], name);
      assert.ok(!db.queries.some((q) => q.table === "uploads" && isInsert(q)), "no captioned upload is reserved");
    }
  }
});
