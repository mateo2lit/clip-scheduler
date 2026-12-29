// Run: node --test scripts/test-upload-signed-link.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { loadModule, fakeDb, nextServer, teamAuthAs } from "./harness.mjs";

async function getUpload(file_path) {
  const db = fakeDb({
    uploads: () => ({ data: { id: "up", bucket: "clips", file_path, file_size: 1, user_id: "uploader" }, error: null }),
    "storage:createSignedUrl": (_b, path) => ({ data: { signedUrl: `signed:${path}` }, error: null }),
  });
  const route = loadModule("src/app/api/uploads/[id]/route.ts", {
    "next/server": nextServer, "@/lib/supabaseAdmin": { supabaseAdmin: db },
    "@/lib/teamAuth": teamAuthAs({ teamId: "t", userId: "teammate", role: "member" }),
    "@/lib/ownership": loadModule("src/lib/ownership.ts", {}).exports, "@/lib/uploadDeletion": {},
  });
  const res = await route.exports.GET(new Request("https://x"), { params: Promise.resolve({ id: "up" }) });
  return { body: await res.json(), signed: db.storageCalls.length };
}

test("a file in the team's folder or the uploader's own folder gets a link, for teammates too", async () => {
  for (const path of ["t/1-a.mp4", "t/ai_job_0.mp4", "uploader/1-a.mp4"]) {
    const { body } = await getUpload(path);
    assert.equal(body.signedUrl, `signed:${path}`);
    assert.deepEqual(body.upload, { id: "up", bucket: "clips", file_path: path, file_size: 1 });
  }
});

test("a row pointing outside those folders is never signed", async () => {
  for (const path of ["t2/a.mp4", "t/../t2/a.mp4", "", null]) {
    const { body, signed } = await getUpload(path);
    assert.equal(body.ok, true);
    assert.equal(body.signedUrl, null);
    assert.equal(signed, 0);
  }
});
