// Run: node --test scripts/test-upload-create-checks.mjs
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { root, loadModule, fakeDb, nextServer, teamAuthAs } from "./harness.mjs";
import { fakeSupabase } from "./fakeSupabase.mjs";

const GB = 1024 ** 3;
const storageLimits = loadModule("src/lib/storageLimits.ts", {}).exports;
const ownership = loadModule("src/lib/ownership.ts", {}).exports;
const allowance = loadModule("src/lib/uploadAllowance.ts", { "@/lib/storageLimits": storageLimits, "@/lib/ownership": ownership }).exports;

async function register(body, { objects = { "t/1-a.mp4": 1234, "u/1-a.mp4": 99 }, usedBytes = 0, env = {}, plan = "active",
  teamError = null, createdAt = new Date().toISOString(), rowsWithPath = [] } = {}) {
  const db = fakeDb({
    teams: () => (teamError ? { data: null, error: teamError } : { data: { plan_status: plan, plan: "creator" }, error: null }),
    uploads: (q) => (q.ops.includes("insert") ? { data: { id: "new-up" }, error: null }
      : q.args.some(([op, col]) => op === "eq" && col === "file_path") ? { data: rowsWithPath, error: null }
      : { data: [{ file_size: usedBytes }], error: null }),
    "storage:info": (_bucket, p) => (p in objects ? { data: { size: objects[p], createdAt }, error: null }
      : { data: null, error: { message: "Object not found" } }),
  });
  const mocks = {
    "next/server": nextServer,
    "@/lib/supabaseAdmin": { supabaseAdmin: db },
    "@/lib/teamAuth": teamAuthAs({ teamId: "t", userId: "u", role: "member" }),
    "@/lib/uploadAllowance": allowance,
    "@/lib/ownership": ownership,
    "@/lib/uploadsBucket": loadModule("src/lib/uploadsBucket.ts", {}, { env }).exports,
  };
  const logged = [];
  const route = loadModule("src/app/api/uploads/create/route.ts", mocks,
    { env, console: { error: (...a) => logged.push(a.map(String).join(" ")), warn() {}, log() {} } });
  const res = await route.exports.POST(new Request("https://clipdash.test/api/uploads/create",
    { method: "POST", body: JSON.stringify(body) }));
  const insert = db.queries.find((q) => q.table === "uploads" && q.ops.includes("insert"));
  return { status: res.status, body: await res.json(), insert, storageCalls: db.storageCalls, logged,
    removed: db.storageCalls.filter((c) => c.op === "remove").flatMap((c) => [...c.args[0]]) };
}

const FRESH = "t/1790000000000-a.mp4";
const freshFile = { objects: { [FRESH]: 1234 } };
const full = { ...freshFile, usedBytes: 25 * GB - 100 };

test("a file refused for its plan or for space is removed again", async () => {
  const noPlan = await register({ bucket: "clips", file_path: FRESH }, { ...freshFile, plan: "canceled" });
  assert.deepEqual([noPlan.status, noPlan.body.error, noPlan.removed], [403, "Subscribe to upload videos", [FRESH]]);
  const noSpace = await register({ bucket: "clips", file_path: FRESH }, full);
  assert.equal(noSpace.status, 403);
  assert.match(noSpace.body.error, /Storage limit reached \(25 GB\)/);
  assert.deepEqual(noSpace.removed, [FRESH]);
  assert.equal(noSpace.insert, undefined);
});

test("a refused file stays when an upload uses it, it isn't new, or it isn't one the upload page made", async () => {
  const cases = [
    [FRESH, { rowsWithPath: [{ id: "up1" }] }],
    [FRESH, { createdAt: new Date(Date.now() - 25 * 3600_000).toISOString() }],
    [FRESH, { createdAt: null }],
    ...["t/ai_job_0.mp4", "t/thumbnails/1790000000000-auto.jpg", "t/brand/1790000000000-logo.png", "u/1790000000000-a.mp4"].map((p) => [p, { objects: { [p]: 5000 } }]),
  ];
  for (const [file_path, over] of cases) {
    const out = await register({ bucket: "clips", file_path }, { ...full, ...over });
    assert.equal(out.status, 403, file_path);
    assert.deepEqual(out.removed, [], `${file_path} ${JSON.stringify(over)}`);
  }
});

test("a plan that can't be read is an error, not a missing plan, and the file stays", async () => {
  const out = await register({ bucket: "clips", file_path: FRESH }, { ...freshFile, teamError: { message: "timeout" } });
  assert.equal(out.status, 500);
  assert.deepEqual(out.removed, []);
});

test("every storage message gives the same advice, and doesn't promise that posting always frees space", () => {
  for (const file of ["src/lib/uploadAllowance.ts", "src/lib/cloudImport.ts", "src/app/api/imports/route.ts", "src/app/api/conversions/route.ts"]) {
    const text = fs.readFileSync(path.join(root, file), "utf8");
    assert.ok(text.includes("Some videos are removed from storage once every post using them is out. If you need space, email support@clipdash.org."), file);
    assert.doesNotMatch(text, /Delete (drafts|old uploads)/, file);
  }
});

test("an accepted file is never removed", async () => {
  const out = await register({ bucket: "clips", file_path: FRESH }, freshFile);
  assert.equal(out.status, 200);
  assert.deepEqual(out.removed, []);
});

test("the check before an upload gives the answer the upload would get", async () => {
  const check = async (body, { plan = "active", files = [] } = {}) => {
    const fake = fakeSupabase({ teams: [{ id: "t", plan: "creator", plan_status: plan }], uploads: files }, { maxRows: 1000 });
    const route = loadModule("src/app/api/uploads/check/route.ts", {
      "next/server": nextServer, "@/lib/supabaseAdmin": { supabaseAdmin: fake.client },
      "@/lib/teamAuth": teamAuthAs({ teamId: "t", userId: "u", role: "member" }), "@/lib/uploadAllowance": allowance,
    });
    const res = await route.exports.POST(new Request("https://clipdash.test", { method: "POST", body: JSON.stringify(body) }));
    return { status: res.status, ...(await res.json()) };
  };
  const file = (id, file_size, over = {}) => ({ id, team_id: "t", file_size, storage_deleted: false, ...over });
  assert.equal((await check({ file_size: GB })).ok, true);
  assert.equal((await check({ file_size: GB }, { plan: "past_due" })).error, "Subscribe to upload videos");
  const nearlyFull = [file("a", 24.5 * GB), file("b", 10 * GB, { storage_deleted: true }), file("c", 10 * GB, { team_id: "t2" })];
  const refused = await check({ file_size: 2 * GB }, { files: nearlyFull });
  assert.equal(refused.status, 403);
  assert.match(refused.error, /You have 0\.5 GB left/);
  assert.equal((await check({ file_size: 0.4 * GB }, { files: nearlyFull })).ok, true);
  for (const file_size of [0, -1, "x", undefined]) assert.equal((await check({ file_size })).status, 400);
  // More files than one database answer holds
  const many = Array.from({ length: 2500 }, (_, i) => file(String(i).padStart(5, "0"), 0.01 * GB));
  assert.equal((await check({ file_size: GB }, { files: many })).status, 403);
});

test("a Storage lookup error is logged (message only) before the usual 400", async () => {
  const out = await register({ bucket: "clips", file_path: "t/missing.mp4" });
  assert.equal(out.status, 400);
  assert.equal(out.body.error, "We couldn't find the uploaded file. Please upload it again.");
  assert.equal(out.logged.length, 1);
  assert.match(out.logged[0], /Object not found/);
  assert.ok(!out.logged[0].includes("missing.mp4"), "the log carries the path");
});

test("a team-folder upload is registered with the size Storage reports, not the body's", async () => {
  const out = await register({ bucket: "clips", file_path: "t/1-a.mp4", file_size: 1 });
  assert.equal(out.status, 200);
  assert.equal(out.body.id, "new-up");
  assert.equal(out.insert.payload.file_size, 1234);
  assert.equal(out.insert.payload.bucket, "clips");
});

test("a file under the caller's own folder is accepted (composer fallback when there is no team id)", async () => {
  assert.equal((await register({ bucket: "clips", file_path: "u/1-a.mp4" })).status, 200);
});

test("another team's or another user's folder, or a traversal, is refused before Storage is asked", async () => {
  for (const file_path of ["t2/x.mp4", "u2/x.mp4", "t/../t2/x.mp4", "t/%2e%2e/t2/x.mp4"]) {
    const out = await register({ bucket: "clips", file_path });
    assert.equal(out.status, 403, file_path);
    assert.equal(out.body.error, "That file isn't in your team's storage.");
    assert.equal(out.storageCalls.length, 0);
    assert.equal(out.insert, undefined);
  }
});

test("any other bucket is refused", async () => {
  const out = await register({ bucket: "avatars", file_path: "t/1-a.mp4" });
  assert.equal(out.status, 400);
  assert.equal(out.body.error, "Unknown storage bucket.");
});

test("a path with no object behind it is refused", async () => {
  const out = await register({ bucket: "clips", file_path: "t/missing.mp4" });
  assert.equal(out.status, 400);
  assert.match(out.body.error, /couldn't find the uploaded file/);
  assert.equal(out.insert, undefined);
});

test("the storage cap counts the real size, not the declared one", async () => {
  const out = await register({ bucket: "clips", file_path: "t/1-a.mp4", file_size: 1 }, { usedBytes: 25 * GB - 100 });
  assert.equal(out.status, 403);
  assert.match(out.body.error, /Storage limit reached/);
});

test("the bucket follows the composer's env variables", async () => {
  const env = { NEXT_PUBLIC_UPLOADS_BUCKET: "media" };
  assert.equal((await register({ bucket: "media", file_path: "t/1-a.mp4" }, { env })).status, 200);
  assert.equal((await register({ bucket: "clips", file_path: "t/1-a.mp4" }, { env })).status, 400);
});

test("the API upload-ticket folder (<team or user>/api/...) is refused, so one object never gets two uploads rows", async () => {
  const objects = { "t/api/x.mp4": 9, "u/api/x.mp4": 9, "t/apix/1.mp4": 9, "t/sub/api/1.mp4": 9 };
  for (const file_path of ["t/api/x.mp4", "u/api/x.mp4"]) {
    const out = await register({ bucket: "clips", file_path }, { objects });
    assert.equal(out.status, 403, file_path);
    assert.equal(out.body.error, "That file isn't in your team's storage.");
    assert.equal(out.storageCalls.length, 0);
    assert.equal(out.insert, undefined);
  }
  // Only the second segment is reserved.
  for (const file_path of ["t/apix/1.mp4", "t/sub/api/1.mp4"]) assert.equal((await register({ bucket: "clips", file_path }, { objects })).status, 200, file_path);
});

const receipt = { bucket: "clips", file_path: FRESH, file_size: 1, registration_id: "10f4eeac-70f3-45c0-9305-b21cd973a645" };
function composerReceipt(existing = []) {
  const db = fakeSupabase({
    teams: [{id:"t",plan:"creator",plan_status:"active"}], uploads: existing,
  }, { unique:{ uploads:[["id"]] }, objects:{ ["clips/"+FRESH]:{size:1234} } });
  const route = loadModule("src/app/api/uploads/create/route.ts", {
    "next/server": nextServer, "@/lib/supabaseAdmin": { supabaseAdmin: db.client },
    "@/lib/teamAuth": teamAuthAs({teamId:"t",userId:"u",role:"member"}),
    "@/lib/uploadAllowance": allowance, "@/lib/ownership": ownership,
    "@/lib/uploadsBucket": loadModule("src/lib/uploadsBucket.ts", {}).exports,
  });
  const finish = async () => {
    const result = await route.exports.POST(new Request("https://clipdash.test/api/uploads/create",
      {method:"POST",body:JSON.stringify(receipt)}));
    return {status:result.status,...await result.json()};
  };
  return { db, finish };
}

test("concurrent and repeated composer registrations save one file and count its real size once", async () => {
  const {db,finish} = composerReceipt();
  const saved = {status:200,ok:true,id:receipt.registration_id};
  assert.deepEqual(await Promise.all([finish(),finish()]),[saved,saved]);
  assert.equal(db.tables.uploads.length,1);
  assert.equal(db.tables.uploads[0].file_size,1234);
  db.tables.uploads.push({id:"full",team_id:"t",storage_deleted:false,file_size:25*GB});
  assert.deepEqual(await finish(),saved);
  assert.equal(db.tables.uploads.length,2);
  assert.deepEqual(db.storage.removed,[]);
});

test("a receipt cannot return or change another upload", async () => {
  const row = { id:receipt.registration_id,team_id:"t",user_id:"u",bucket:"clips",
    file_path:FRESH,file_size:1234,storage_deleted:false };
  for (const mismatch of [{team_id:"other"},{user_id:"other"},{bucket:"other"},{file_path:"t/other.mp4"},{storage_deleted:true}]) {
    const existing = {...row,...mismatch};
    const {db,finish} = composerReceipt([existing]);
    const result = await finish();
    assert.equal(result.status,409);
    assert.equal(result.id,undefined);
    assert.deepEqual(db.tables.uploads,[existing]);
  }
  for (const invalid of [{registration_id:"bad"},{file_path:"t/ai_clip_1.mp4"}]) {
    const res = await register({...receipt,...invalid});
    assert.equal(res.status,400);
    assert.equal(res.storageCalls.length,0);
  }
});

test("a temporary storage failure keeps a completed transfer eligible to finish saving", async () => {
  const {db,finish} = composerReceipt();
  const storage = db.client.storage;
  const from = storage.from;
  storage.from = () => ({info:async () => ({data:null,error:{message:"offline",status:503}})});
  assert.equal((await finish()).status,503);
  assert.deepEqual(db.tables.uploads,[]);
  assert.deepEqual(db.storage.removed,[]);
  storage.from = from;
  assert.equal((await finish()).id,receipt.registration_id);
  assert.equal(db.tables.uploads.length,1);
});

test("a delayed response can consume the last of the quota before the retry reaches the allowance check", async () => {
  const {db,finish} = composerReceipt();
  const from = db.client.storage.from;
  db.client.storage.from = bucket => {
    const api = from(bucket);
    return {...api, info: async path => {
      db.tables.uploads.push({
        id: receipt.registration_id, user_id:"u", team_id:"t", bucket, file_path:path,
        storage_deleted:false, file_size:25*GB,
      });
      return api.info(path);
    }};
  };
  assert.deepEqual(await finish(),{ok:true,id:receipt.registration_id,status:200});
  assert.equal(db.tables.uploads.length,1);
  assert.deepEqual(db.storage.removed,[]);
});
