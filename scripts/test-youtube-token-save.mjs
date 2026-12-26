// Run: node --test scripts/test-youtube-token-save.mjs
// After refreshing the YouTube token the uploader saves it on the account. It wrote the expiry
// to `expires_at`, a column platform_accounts does not have (it is `expiry`), and ignored the
// error, so the token was never saved. A failed save must still not fail the upload.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";
import { Readable } from "node:stream";
import ts from "typescript";
import * as postingRules from "../src/lib/postingRules.ts";

function loadUploader({ updateError = null } = {}) {
  const updates = [];
  const logs = [];
  const source = fs.readFileSync(new URL("../src/lib/youtubeUpload.ts", import.meta.url), "utf8");
  const compiled = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const mocks = {
    "node:stream": { Readable },
    "./youtube": {
      getYouTubeOAuthClient: async () => ({}),
      readOAuthTokens: () => ({ accessToken: "new-access", expiresAt: new Date("2026-12-10T13:00:00Z") }),
      getYouTubeApi: () => ({ videos: { insert: async () => ({ data: { id: "vid-1" } }) } }),
    },
    "./supabaseAdmin": {
      supabaseAdmin: {
        from(table) {
          const call = { table, ops: [] };
          updates.push(call);
          const b = new Proxy({}, {
            get: (_, p) => (p === "then"
              ? (resolve) => resolve({ data: null, error: updateError })
              : (...a) => { call.ops.push([p, ...a]); return b; }),
          });
          return b;
        },
        storage: { from: () => ({ createSignedUrl: async () => ({ data: { signedUrl: "https://storage.example.invalid/v.mp4" } }) }) },
      },
    },
  };
  const exports = {};
  const context = vm.createContext({
    exports,
    console: { error: (...a) => logs.push(a.join(" ")), warn() {}, log() {} },
    require(specifier) {
      if (Object.hasOwn(mocks, specifier)) return mocks[specifier];
      if (specifier === "./postingRules") return postingRules;
      throw new Error(`Unexpected import: ${specifier}`);
    },
    fetch: async () => new Response(new Uint8Array([0, 1, 2])),
  });
  new vm.Script(compiled).runInContext(context);
  return { upload: exports.uploadSupabaseVideoToYouTube, updates, logs };
}

const args = {
  userId: "u1", platformAccountId: "a1", refreshToken: "rt", bucket: "clips", storagePath: "v.mp4",
  title: "T", privacyStatus: "private",
};

test("the refreshed token is saved to the account's real columns", async () => {
  const { upload, updates } = loadUploader();
  assert.equal((await upload(args)).youtubeVideoId, "vid-1");
  const call = updates.find((c) => c.table === "platform_accounts");
  const values = JSON.parse(JSON.stringify(call.ops.find(([op]) => op === "update")[1]));
  assert.deepEqual(values, { access_token: "new-access", expiry: "2026-12-10T13:00:00.000Z" });
  assert.ok(call.ops.some(([op, col, val]) => op === "eq" && col === "id" && val === "a1"));
});

test("a failed save is logged and the upload still goes ahead", async () => {
  const { upload, logs } = loadUploader({ updateError: { message: "column does not exist" } });
  assert.equal((await upload(args)).youtubeVideoId, "vid-1");
  assert.ok(logs.some((l) => l.includes("[youtube] token save failed")), logs.join("\n"));
});
