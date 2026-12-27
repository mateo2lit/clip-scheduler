// Run: node --test scripts/test-meta-data-deletion.mjs
// Meta's data-deletion callback (POST /api/account/delete): Meta sends a form-encoded,
// HMAC-signed `signed_request`. Loads the real route with a mocked database.
import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { loadTs } from "./harness.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const FB_SECRET = "fb-app-secret";
const IG_SECRET = "ig-app-secret";

function fakeDb(error = null, deletedRows = [{ id: "a1" }]) {
  const queries = [];
  return {
    queries,
    from(table) {
      const q = { table, ops: [], args: [] };
      queries.push(q);
      const chain = new Proxy({}, {
        get(_, prop) {
          if (prop === "then") return (resolve) => resolve({ data: error ? null : deletedRows, error });
          return (...args) => { q.ops.push(prop); q.args.push([prop, ...args]); return chain; };
        },
      });
      return chain;
    },
  };
}

function loadRoute(db) {
  const relative = "src/app/api/account/delete/route.ts";
  const compiled = ts.transpileModule(fs.readFileSync(path.join(root, relative), "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 }, fileName: relative,
  }).outputText;
  const exports = {};
  const mocks = {
    crypto,
    "@/lib/deletionReceipt": receipts,
    "next/server": { NextResponse: { json: (body, init) => Response.json(body, init) } },
    "@/lib/supabaseAdmin": { supabaseAdmin: db },
    "@/lib/teamAuth": { getSessionUser: async () => ({ ok: false }) },
    "@/lib/accountDeletion": { deleteAccount: async () => { throw new Error("not used by Meta's callback"); } },
  };
  const context = vm.createContext({
    exports, URL, URLSearchParams, Request, Response, Headers, Promise, Buffer, JSON, Date, String,
    process: { env: { FACEBOOK_APP_SECRET: FB_SECRET, INSTAGRAM_APP_SECRET: IG_SECRET, SITE_URL: "https://clipdash.test" } },
    console: { error() {}, warn() {}, log() {} },
    require(s) { if (Object.hasOwn(mocks, s)) return mocks[s]; throw new Error(`Unmocked import blocked: ${s}`); },
    async fetch(url) { throw new Error(`Unmocked network call blocked: ${url}`); },
  });
  new vm.Script(compiled, { filename: relative }).runInContext(context, { timeout: 30000 });
  return exports;
}

const appSecrets = { FACEBOOK_APP_SECRET: FB_SECRET, INSTAGRAM_APP_SECRET: IG_SECRET };
const receipts = loadTs("src/lib/deletionReceipt.ts", { env: appSecrets });
const b64url = (buf) => Buffer.from(buf).toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
function signedRequest(payload, secret) {
  const encoded = b64url(JSON.stringify(payload));
  const sig = b64url(crypto.createHmac("sha256", secret).update(encoded).digest());
  return `${sig}.${encoded}`;
}
const formPost = (sr) => new Request("https://clipdash.test/api/account/delete", {
  method: "POST",
  headers: { "Content-Type": "application/x-www-form-urlencoded" },
  body: new URLSearchParams({ signed_request: sr }).toString(),
});
const deletes = (db) => db.queries.filter((q) => q.table === "platform_accounts" && q.ops.includes("delete"))
  .map((q) => q.args.filter(([op]) => op === "eq").map(([, col, v]) => `${col}=${v}`).join(" "));

const payload = { algorithm: "HMAC-SHA256", issued_at: 1790000000, user_id: "1234567890" };

test("Meta deletion: a form-encoded Facebook request deletes that person's Facebook connections", async () => {
  const db = fakeDb();
  const res = await loadRoute(db).POST(formPost(signedRequest(payload, FB_SECRET)));
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.match(body.confirmation_code, /^[0-9a-z]+$/, "Meta asks for letters and digits");
  assert.ok(!JSON.stringify(body).includes("1234567890"), "the link doesn't say whose request it was");
  assert.equal(body.url, `https://clipdash.test/data-deletion/${body.confirmation_code}`);
  const receipt = receipts.readDeletionReceipt(body.confirmation_code);
  assert.deepEqual([receipt.app, receipt.deleted], ["facebook", true]);
  assert.ok(Math.abs(receipt.at - Date.now()) < 60_000);
  assert.deepEqual(deletes(db), ["provider=facebook meta_user_id=1234567890"]);
});

test("Meta deletion: an Instagram request deletes Instagram connections, including older rows", async () => {
  const db = fakeDb();
  const res = await loadRoute(db).POST(formPost(signedRequest(payload, IG_SECRET)));
  assert.equal(res.status, 200);
  assert.deepEqual(deletes(db), ["provider=instagram meta_user_id=1234567890", "provider=instagram ig_user_id=1234567890"]);
});

test("Meta deletion: a request that matches no connection gets a code that says nothing was deleted", async () => {
  for (const [secret, app] of [[FB_SECRET, "facebook"], [IG_SECRET, "instagram"]]) {
    const res = await loadRoute(fakeDb(null, [])).POST(formPost(signedRequest(payload, secret)));
    assert.equal(res.status, 200);
    const receipt = receipts.readDeletionReceipt((await res.json()).confirmation_code);
    assert.deepEqual([receipt.app, receipt.deleted], [app, false]);
  }
});

test("Meta deletion: a changed or made-up code is not recognised", () => {
  const code = receipts.createDeletionReceipt({ app: "facebook", deleted: false, at: new Date() });
  assert.ok(receipts.readDeletionReceipt(code));
  for (const bad of [`1${code.slice(1)}`, `${code[0]}i${code.slice(2)}`, code.slice(0, -1), "", "del_1_2"]) {
    assert.equal(receipts.readDeletionReceipt(bad), null, bad);
  }
  assert.equal(loadTs("src/lib/deletionReceipt.ts", { env: {} }).readDeletionReceipt(code), null);
});

test("Meta deletion: a delete that fails gets an error, not a confirmation code", async () => {
  for (const secret of [FB_SECRET, IG_SECRET]) {
    const res = await loadRoute(fakeDb({ message: "timeout" })).POST(formPost(signedRequest(payload, secret)));
    assert.equal(res.status, 500);
    assert.equal((await res.json()).confirmation_code, undefined);
  }
});

test("Meta deletion: a forged or tampered request deletes nothing", async () => {
  for (const sr of [
    signedRequest(payload, "attacker-secret"),
    // valid signature, payload swapped for someone else's ID
    signedRequest(payload, FB_SECRET).split(".")[0] + "." + b64url(JSON.stringify({ ...payload, user_id: "999" })),
  ]) {
    const db = fakeDb();
    const res = await loadRoute(db).POST(formPost(sr));
    assert.equal(res.status, 403);
    assert.deepEqual(deletes(db), []);
  }
});

test("Meta deletion: malformed requests get a 400, not a 500", async () => {
  for (const body of ["", "signed_request=nodot", "signed_request=" + encodeURIComponent(signedRequest({ ...payload, user_id: "1 or 1=1" }, FB_SECRET))]) {
    const db = fakeDb();
    const res = await loadRoute(db).POST(new Request("https://clipdash.test/api/account/delete", {
      method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body,
    }));
    assert.equal(res.status, 400, `body: ${body.slice(0, 40)}`);
    assert.deepEqual(deletes(db), []);
  }
});
