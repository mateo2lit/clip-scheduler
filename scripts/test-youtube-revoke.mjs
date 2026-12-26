// Run: node --test scripts/test-youtube-revoke.mjs
// YouTube API Services policy III.D.2.c.1: when a user revokes consent through the API client,
// "the API Client must programmatically revoke that token right away". Disconnecting a YouTube
// account (and deleting the Clip Dash account) now calls Google's revoke endpoint before the row
// is deleted; a failed revoke never blocks the disconnect. Loads the real routes with a mocked
// database and network.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import * as postingRules from "../src/lib/postingRules.ts";
import * as needsReconnectModule from "../src/lib/needsReconnect.ts";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

/** Chainable Supabase stand-in: records every query and answers from `responses[table](q)`. */
function fakeDb(responses = {}) {
  const queries = [];
  return {
    queries,
    storage: { from: () => ({ remove: async () => ({ data: null, error: null }) }) },
    auth: { admin: { deleteUser: async () => ({ error: null }) } },
    from(table) {
      const q = { table, ops: [], args: [] };
      queries.push(q);
      const chain = new Proxy({}, {
        get(_, prop) {
          if (prop === "then") return (resolve, reject) => Promise.resolve(responses[table]?.(q) ?? { data: null, error: null }).then(resolve, reject);
          return (...args) => { q.ops.push(prop); q.args.push([prop, ...args]); return chain; };
        },
      });
      return chain;
    },
  };
}

function compile(relative) {
  return ts.transpileModule(fs.readFileSync(path.join(root, relative), "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 }, fileName: relative,
  }).outputText;
}

/** `network(url, options)` answers each request; returns { status } or throws. */
function load(relative, db, network, extraMocks = {}) {
  const requests = [];
  const logs = [];
  const sandbox = (mocks) => {
    const exports = {};
    const context = vm.createContext({
      exports, URL, URLSearchParams, Request, Response, Headers, Promise, JSON, Date, String, Error, AbortSignal,
      process: { env: {} },
      console: { error: (...a) => logs.push(a.join(" ")), warn: (...a) => logs.push(a.join(" ")), log() {} },
      require(s) { if (Object.hasOwn(mocks, s)) return mocks[s]; throw new Error(`Unmocked import blocked: ${s}`); },
      async fetch(url, options) {
        requests.push({ url: String(url), options });
        const r = await network(String(url), options);
        return new Response(r.body ?? "", { status: r.status ?? 200 });
      },
    });
    return { exports, context };
  };
  const helper = sandbox({ "./supabaseAdmin": { supabaseAdmin: db } });
  new vm.Script(compile("src/lib/googleRevoke.ts")).runInContext(helper.context, { timeout: 30000 });
  // TikTok and X are covered by test-platform-revoke.mjs
  const revoke = sandbox({
    "@/lib/supabaseAdmin": { supabaseAdmin: db }, "@/lib/googleRevoke": helper.exports, "@/lib/withDeadline": { withDeadline: (work) => work },
    "@/lib/tiktok": { getTikTokAccessToken: async () => { throw new Error("not here"); } }, "@/lib/x": {},
  });
  new vm.Script(compile("src/lib/platformRevoke.ts")).runInContext(revoke.context, { timeout: 30000 });
  const route = sandbox({
    "next/server": { NextResponse: { json: (body, init) => Response.json(body, init) } },
    "@/lib/supabaseAdmin": { supabaseAdmin: db },
    "@/lib/teamAuth": {
      getTeamContext: async () => ({ ok: true, ctx: { userId: "u1", teamId: "t1", role: "owner" } }),
      requireOwnerOrAdmin: () => null,
    },
    "@/lib/platformRevoke": revoke.exports,
    "@/lib/postingRules": postingRules,
    "@/lib/needsReconnect": needsReconnectModule,
    "@/lib/pinterestBoards": {},
    "@/lib/stripe": { getStripe: () => ({}) },
    ...extraMocks,
  });
  new vm.Script(compile(relative)).runInContext(route.context, { timeout: 30000 });
  return { exports: route.exports, requests, logs };
}

const ytRow = { id: "acct-yt", provider: "youtube", platform_user_id: "UCchan", refresh_token: "1//refresh-secret", access_token: "ya29.access-secret" };

/** platform_accounts: the select before delete returns `rows`; the "still connected elsewhere" check returns `others`. */
function accountsDb(rows, others = []) {
  return fakeDb({
    platform_accounts: (q) => {
      if (q.ops.includes("delete")) return { data: null, error: null };
      if (q.ops.includes("neq") || q.ops.includes("not")) return { data: others, error: null };
      return { data: rows, error: null };
    },
  });
}

const disconnect = (route, id = "acct-yt") =>
  route.exports.DELETE(new Request(`https://clipdash.test/api/platform-accounts?id=${id}`, { method: "DELETE" }));
const revokeCalls = (r) => r.requests.filter((x) => x.url.startsWith("https://oauth2.googleapis.com/revoke"));
const deleted = (db) => db.queries.some((q) => q.table === "platform_accounts" && q.ops.includes("delete"));

test("disconnecting YouTube revokes the refresh token at Google, then deletes the row", async () => {
  const db = accountsDb([ytRow]);
  const order = [];
  const route = load("src/app/api/platform-accounts/route.ts", db, async () => { order.push("revoke"); return { status: 200 }; });
  const origFrom = db.from.bind(db);
  db.from = (t) => { const c = origFrom(t); return new Proxy(c, { get(target, p) { if (p === "delete") order.push("delete"); return target[p]; } }); };
  const res = await disconnect(route);
  assert.equal(res.status, 200);
  const [call] = revokeCalls(route);
  assert.ok(call, "Google's revoke endpoint was called");
  assert.equal(call.options.method, "POST");
  assert.equal(call.options.headers["Content-Type"], "application/x-www-form-urlencoded");
  assert.equal(new URLSearchParams(call.options.body).get("token"), "1//refresh-secret", "the refresh token (revokes the whole grant)");
  assert.ok(!call.url.includes("secret"), "token is in the body, not the URL");
  assert.deepEqual(order, ["revoke", "delete"]);
});

test("with no refresh token, the access token is revoked", async () => {
  const db = accountsDb([{ ...ytRow, refresh_token: null }]);
  const route = load("src/app/api/platform-accounts/route.ts", db, async () => ({ status: 200 }));
  await disconnect(route);
  assert.equal(new URLSearchParams(revokeCalls(route)[0].options.body).get("token"), "ya29.access-secret");
});

for (const [label, network] of [
  ["Google answers 400", async () => ({ status: 400, body: '{"error":"invalid_token"}' })],
  ["the network fails", async () => { throw new Error("fetch failed for 1//refresh-secret"); }],
]) {
  test(`a failed revoke (${label}) still disconnects, and the token is never logged`, async () => {
    const db = accountsDb([ytRow]);
    const route = load("src/app/api/platform-accounts/route.ts", db, network);
    const res = await disconnect(route);
    assert.equal(res.status, 200);
    assert.ok(deleted(db));
    assert.ok(route.logs.some((l) => l.includes("[youtube-revoke]")), "short tagged log");
    assert.ok(!route.logs.some((l) => l.includes("secret")), "no token in logs");
  });
}

test("other platforms are disconnected without any revoke call", async () => {
  const db = accountsDb([{ id: "acct-li", provider: "linkedin", platform_user_id: "li", refresh_token: "r", access_token: "a" }]);
  const route = load("src/app/api/platform-accounts/route.ts", db, async (url) => { throw new Error(`unexpected ${url}`); });
  const res = await disconnect(route, "acct-li");
  assert.equal(res.status, 200);
  assert.equal(route.requests.length, 0);
  assert.ok(deleted(db));
});

test("a channel still connected in another row is not revoked (revoking would cut that connection off too)", async () => {
  const db = accountsDb([ytRow], [{ id: "acct-other" }]);
  const route = load("src/app/api/platform-accounts/route.ts", db, async () => ({ status: 200 }));
  const res = await disconnect(route);
  assert.equal(res.status, 200);
  assert.equal(revokeCalls(route).length, 0);
  assert.ok(deleted(db));
});

test("the grant stays while the team keeps another YouTube account (one Google login can hold several channels)", async () => {
  const kept = fakeDb({
    platform_accounts: (q) => {
      if (q.ops.includes("delete")) return { data: null, error: null };
      const byTeam = q.args.some(([op, c]) => op === "eq" && c === "team_id");
      if (q.ops.includes("not")) return { data: byTeam ? [{ id: "second-channel" }] : [], error: null };
      return { data: [{ ...ytRow, team_id: "t1" }], error: null };
    },
  });
  const route = load("src/app/api/platform-accounts/route.ts", kept, async () => ({ status: 200 }));
  assert.equal((await disconnect(route)).status, 200);
  assert.equal(revokeCalls(route).length, 0);
  assert.ok(deleted(kept));

  const last = accountsDb([{ ...ytRow, team_id: "t1" }]);
  const again = load("src/app/api/platform-accounts/route.ts", last, async () => ({ status: 200 }));
  await disconnect(again);
  assert.equal(revokeCalls(again).length, 1, "revoked with the team's last YouTube account");
});

test("a failed account lookup still disconnects", async () => {
  const db = fakeDb({ platform_accounts: (q) => (q.ops.includes("delete") ? { data: null, error: null } : { data: null, error: { message: "boom" } }) });
  const route = load("src/app/api/platform-accounts/route.ts", db, async () => ({ status: 200 }));
  const res = await disconnect(route);
  assert.equal(res.status, 200);
  assert.ok(deleted(db));
});

test("deleting the Clip Dash account revokes its YouTube tokens before deleting the rows", async () => {
  const db = accountsDb([ytRow, { id: "acct-tt", provider: "tiktok", platform_user_id: "tt", refresh_token: "r", access_token: "a" }]);
  db.auth.admin.getUserById = async () => ({ data: { user: { id: "u1", email: "u1@example.test" } }, error: null });
  db.storage.from = () => ({ list: async () => ({ data: [], error: null }), remove: async () => ({ data: null, error: null }) });
  // The deletion library imports the same helpers as the route under test
  const route = load("src/lib/accountDeletion.ts", db, async () => ({ status: 200 }), {
    "@/lib/ownership": await import("../src/lib/ownership.ts"),
    "@/lib/uploadsBucket": { getUploadsBucket: () => "clips" },
    "@/lib/workspaces": { hasLivePlan: () => false },
  });
  const res = await route.exports.deleteAccount("u1");
  assert.equal(res.ok, true);
  assert.equal(revokeCalls(route).length, 1, "only the YouTube account");
  assert.equal(new URLSearchParams(revokeCalls(route)[0].options.body).get("token"), "1//refresh-secret");
  assert.ok(deleted(db));
});
