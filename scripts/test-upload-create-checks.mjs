// Run: node --test scripts/test-upload-create-checks.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { loadModule, fakeDb, nextServer, teamAuthAs } from "./harness.mjs";

const GB = 1024 ** 3;
async function register(body, { objects = { "t/1-a.mp4": 1234, "u/1-a.mp4": 99 }, usedBytes = 0, env = {} } = {}) {
  const db = fakeDb({
    teams: () => ({ data: { plan_status: "active", plan: "creator" }, error: null }),
    uploads: (q) => (q.ops.includes("insert") ? { data: { id: "new-up" }, error: null }
      : { data: [{ file_size: usedBytes }], error: null }),
    "storage:info": (_bucket, p) => (p in objects ? { data: { size: objects[p] }, error: null }
      : { data: null, error: { message: "Object not found" } }),
  });
  const mocks = {
    "next/server": nextServer,
    "@/lib/supabaseAdmin": { supabaseAdmin: db },
    "@/lib/teamAuth": teamAuthAs({ teamId: "t", userId: "u", role: "member" }),
    "@/lib/storageLimits": loadModule("src/lib/storageLimits.ts", {}).exports,
    "@/lib/ownership": loadModule("src/lib/ownership.ts", {}).exports,
    "@/lib/uploadsBucket": loadModule("src/lib/uploadsBucket.ts", {}, { env }).exports,
  };
  const logged = [];
  const route = loadModule("src/app/api/uploads/create/route.ts", mocks,
    { env, console: { error: (...a) => logged.push(a.map(String).join(" ")), warn() {}, log() {} } });
  const res = await route.exports.POST(new Request("https://clipdash.test/api/uploads/create",
    { method: "POST", body: JSON.stringify(body) }));
  const insert = db.queries.find((q) => q.table === "uploads" && q.ops.includes("insert"));
  return { status: res.status, body: await res.json(), insert, storageCalls: db.storageCalls, logged };
}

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
