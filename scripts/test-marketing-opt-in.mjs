// Run: node --test scripts/test-marketing-opt-in.mjs
// Marketing emails go only to people who opted in (Privacy Policy, "Consent"). The opt-in lives in
// notification_preferences.marketing_opt_in, added by a migration that is run by hand, so every
// read and write of it is best effort: sign-up and the existing notification settings must keep
// working before the migration runs.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";
import ts from "typescript";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const NOW = Date.parse("2026-12-04T12:00:00Z");
const NOW_ISO = new Date(NOW).toISOString();
const USER = "user-1";
const TEAM = "team-1";

/**
 * Chainable stand-in for supabaseAdmin. Every query is recorded as { table, ops }, and
 * respond(table, ops) decides what it resolves to (or throws).
 */
function fakeDb(respond, { user = { id: USER, email: "new@example.test", user_metadata: {} } } = {}) {
  const calls = [];
  return {
    calls,
    auth: { getUser: async () => ({ data: { user }, error: null }) },
    from(table) {
      const ops = [];
      calls.push({ table, ops });
      const builder = new Proxy({}, {
        get(_, prop) {
          if (prop === "then") {
            return (resolve, reject) => {
              let answer;
              try { answer = respond(table, ops); } catch (e) { return Promise.reject(e).then(resolve, reject); }
              return Promise.resolve(answer ?? { data: null, error: null }).then(resolve, reject);
            };
          }
          return (...args) => { ops.push([prop, ...args]); return builder; };
        },
      });
      return builder;
    },
  };
}

const has = (ops, name) => ops.some(([op]) => op === name);
const arg = (ops, name) => ops.find(([op]) => op === name)?.[1];
const marketingWrites = (db) =>
  db.calls.filter((c) => c.table === "notification_preferences" &&
    c.ops.some(([op, payload]) => (op === "upsert" || op === "update") && payload && "marketing_opt_in" in payload));

function loadRoute(relative, db) {
  const source = fs.readFileSync(path.join(root, relative), "utf8");
  const compiled = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 }, fileName: relative,
  }).outputText;
  const logged = [];
  const mocks = {
    "next/server": { NextResponse: { json: (body, init) => Response.json(body, init) } },
    "@/lib/supabaseAdmin": { supabaseAdmin: db },
    "@/lib/teamAuth": { getTeamContext: async () => ({ ok: true, ctx: { userId: USER, teamId: TEAM, role: "owner" } }) },
  };
  const FixedDate = class extends Date {
    constructor(...args) { super(...(args.length ? args : [NOW])); }
    static now() { return NOW; }
  };
  const exports = {};
  const record = (...args) => logged.push(args.map(String).join(" "));
  const context = vm.createContext({
    exports, Response, Promise, Set, Error, Date: FixedDate,
    process: { env: {} },
    console: { error: record, warn: record, log: record },
    require(specifier) {
      if (Object.hasOwn(mocks, specifier)) return mocks[specifier];
      throw new Error(`Unmocked import blocked: ${specifier}`);
    },
    fetch() { throw new Error("Unmocked network call blocked"); },
  });
  new vm.Script(compiled, { filename: relative }).runInContext(context, { timeout: 3000 });
  return { route: exports, logged };
}

const authed = (url, init = {}) =>
  new Request(url, { ...init, headers: { Authorization: "Bearer tok", "Content-Type": "application/json", ...(init.headers || {}) } });

// ---------- /api/auth/after-signup ----------

const AFTER_SIGNUP = "src/app/api/auth/after-signup/route.ts";

/** A brand-new user with no team and no invite; optional failure for the opt-in write. */
function newUserDb({ metadata = {}, optInError = null, optInThrows = false, hasTeam = false } = {}) {
  return fakeDb((table, ops) => {
    if (table === "team_members" && has(ops, "select")) return { data: hasTeam ? { id: "tm-1" } : null, error: null };
    if (table === "team_members") return { data: null, error: null };
    if (table === "team_invites") return { data: null, error: null };
    if (table === "teams") return { data: { id: TEAM }, error: null };
    if (table === "notification_preferences") {
      if (optInThrows) throw new Error("column \"marketing_opt_in\" does not exist");
      return { data: null, error: optInError };
    }
    throw new Error(`unexpected table ${table}`);
  }, { user: { id: USER, email: "new@example.test", user_metadata: metadata } });
}

async function callAfterSignup(db) {
  const { route, logged } = loadRoute(AFTER_SIGNUP, db);
  const res = await route.POST(authed("https://clipdash.test/api/auth/after-signup", { method: "POST" }));
  return { res, body: await res.json(), logged };
}

test("after-signup: ticked box on a new account saves the opt-in with source 'signup'", async () => {
  const db = newUserDb({ metadata: { marketing_opt_in: true } });
  const { res, body } = await callAfterSignup(db);
  assert.equal(res.status, 200);
  assert.equal(body.is_new, true);

  const writes = marketingWrites(db);
  assert.equal(writes.length, 1);
  const payload = arg(writes[0].ops, "upsert");
  assert.deepEqual({ ...payload }, {
    user_id: USER, team_id: TEAM, marketing_opt_in: true, marketing_opt_in_at: NOW_ISO, marketing_opt_in_source: "signup",
  });
  assert.equal(writes[0].ops.find(([op]) => op === "upsert")[2].onConflict, "user_id");
});

test("after-signup: no opt-in write unless the metadata says exactly true", async () => {
  for (const metadata of [{}, { marketing_opt_in: false }, { marketing_opt_in: "true" }]) {
    const db = newUserDb({ metadata });
    const { body } = await callAfterSignup(db);
    assert.equal(body.is_new, true);
    assert.equal(marketingWrites(db).length, 0, JSON.stringify(metadata));
    assert.ok(!db.calls.some((c) => c.table === "notification_preferences"));
  }
});

test("after-signup: no opt-in write for a user who already has a team", async () => {
  const db = newUserDb({ metadata: { marketing_opt_in: true }, hasTeam: true });
  const { body } = await callAfterSignup(db);
  assert.equal(body.is_new, false);
  assert.ok(!db.calls.some((c) => c.table === "notification_preferences"));
});

test("after-signup: no opt-in write for a user who joins a team by invite", async () => {
  const db = fakeDb((table, ops) => {
    if (table === "team_members" && has(ops, "select")) return { data: null, error: null };
    if (table === "team_invites" && has(ops, "select")) return { data: { id: "inv-1", team_id: "other-team" }, error: null };
    return { data: null, error: null };
  }, { user: { id: USER, email: "new@example.test", user_metadata: { marketing_opt_in: true } } });
  const { body } = await callAfterSignup(db);
  assert.equal(body.is_new, false);
  assert.ok(!db.calls.some((c) => c.table === "notification_preferences"));
});

test("after-signup: still succeeds when the opt-in write errors or throws (migration not run)", async () => {
  for (const opts of [{ optInError: { message: "column \"marketing_opt_in\" does not exist" } }, { optInThrows: true }]) {
    const db = newUserDb({ metadata: { marketing_opt_in: true }, ...opts });
    const { res, body, logged } = await callAfterSignup(db);
    assert.equal(res.status, 200);
    assert.deepEqual(body, { ok: true, is_new: true, message: "Team created" });
    assert.equal(marketingWrites(db).length, 1);
    assert.ok(logged.length > 0, "the failure is logged");
    assert.ok(!logged.some((line) => line.includes("@")), "no email address in the logs");
  }
});

// ---------- /api/notifications/preferences ----------

const PREFS = "src/app/api/notifications/preferences/route.ts";
const BASE_ROW = { id: "np-1", user_id: USER, team_id: TEAM, notify_post_success: true, notify_post_failed: false, notify_reconnect: true };

/** Preferences table with an existing row; marketingError makes only the marketing write fail. */
function prefsDb({ row = BASE_ROW, marketingError = null } = {}) {
  return fakeDb((table, ops) => {
    assert.equal(table, "notification_preferences");
    const update = arg(ops, "update");
    if (update && "marketing_opt_in" in update) return { data: null, error: marketingError };
    if (update) return { data: { ...row, ...update }, error: null };
    if (has(ops, "insert")) return { data: { ...row, ...arg(ops, "insert") }, error: null };
    return { data: row, error: null };
  });
}

async function put(db, body) {
  const { route, logged } = loadRoute(PREFS, db);
  const res = await route.PUT(authed("https://clipdash.test/api/notifications/preferences", { method: "PUT", body: JSON.stringify(body) }));
  return { res, json: await res.json(), logged };
}

async function get(db) {
  const { route } = loadRoute(PREFS, db);
  const res = await route.GET(authed("https://clipdash.test/api/notifications/preferences"));
  return { res, json: await res.json() };
}

test("preferences GET returns the stored marketing flag", async () => {
  const { res, json } = await get(prefsDb({ row: { ...BASE_ROW, marketing_opt_in: true } }));
  assert.equal(res.status, 200);
  assert.equal(json.ok, true);
  assert.equal(json.preferences.marketing_opt_in, true);
});

test("preferences GET still works before the migration: other prefs as stored, marketing false", async () => {
  // select("*") on a table without the column just leaves it out.
  const { res, json } = await get(prefsDb({ row: BASE_ROW }));
  assert.equal(res.status, 200);
  assert.equal(json.ok, true);
  assert.equal(json.preferences.notify_post_success, true);
  assert.equal(json.preferences.notify_post_failed, false);
  assert.equal(json.preferences.notify_reconnect, true);
  assert.equal(json.preferences.marketing_opt_in, false);
});

test("preferences GET still creates default prefs for a new user", async () => {
  const db = fakeDb((table, ops) => {
    if (has(ops, "insert")) return { data: { ...BASE_ROW, ...arg(ops, "insert") }, error: null };
    return { data: null, error: null };
  });
  const { json } = await get(db);
  assert.equal(json.ok, true);
  assert.equal(json.preferences.notify_post_failed, true);
  assert.equal(json.preferences.marketing_opt_in, false);
  const insert = db.calls.find((c) => has(c.ops, "insert"));
  assert.ok(!("marketing_opt_in" in arg(insert.ops, "insert")), "defaults insert doesn't touch the new columns");
});

test("preferences PUT turning it on sets marketing_opt_in_at and source 'settings'", async () => {
  const db = prefsDb();
  const { res, json } = await put(db, { marketing_opt_in: true });
  assert.equal(res.status, 200);
  assert.equal(json.ok, true);
  assert.equal(json.preferences.marketing_opt_in, true);

  const [write] = marketingWrites(db);
  assert.deepEqual({ ...arg(write.ops, "update") }, {
    marketing_opt_in: true, marketing_opt_in_at: NOW_ISO, marketing_opt_in_source: "settings",
  });
  assert.ok(write.ops.some(([op, col, val]) => op === "eq" && col === "user_id" && val === USER));
  assert.ok(write.ops.some(([op, col, val]) => op === "neq" && col === "marketing_opt_in" && val === true),
    "only writes on a real change, so a repeat yes keeps the original time and source");
});

test("preferences PUT turning it off clears marketing_opt_in_at", async () => {
  const db = prefsDb({ row: { ...BASE_ROW, marketing_opt_in: true } });
  const { json } = await put(db, { marketing_opt_in: false });
  assert.equal(json.ok, true);
  assert.equal(json.preferences.marketing_opt_in, false);
  const [write] = marketingWrites(db);
  assert.deepEqual({ ...arg(write.ops, "update") }, {
    marketing_opt_in: false, marketing_opt_in_at: null, marketing_opt_in_source: "settings",
  });
});

test("preferences PUT from onboarding records source 'onboarding'; unknown sources fall back to 'settings'", async () => {
  let db = prefsDb();
  await put(db, { marketing_opt_in: true, marketing_opt_in_source: "onboarding" });
  assert.equal(arg(marketingWrites(db)[0].ops, "update").marketing_opt_in_source, "onboarding");

  db = prefsDb();
  await put(db, { marketing_opt_in: true, marketing_opt_in_source: "signup" });
  assert.equal(arg(marketingWrites(db)[0].ops, "update").marketing_opt_in_source, "settings");
});

test("preferences PUT without the marketing field never touches the new columns", async () => {
  const db = prefsDb();
  const { json } = await put(db, { notify_post_failed: true });
  assert.equal(json.ok, true);
  assert.equal(json.preferences.notify_post_failed, true);
  assert.equal(marketingWrites(db).length, 0);
});

test("preferences PUT: a failed marketing write reports an error, other prefs still save", async () => {
  const db = prefsDb({ marketingError: { message: "column \"marketing_opt_in\" does not exist" } });
  const { res, json } = await put(db, { marketing_opt_in: true, notify_reconnect: false });
  assert.equal(res.status, 500);
  assert.equal(json.ok, false);
  assert.match(json.error, /product updates/);
  assert.equal(json.preferences.notify_reconnect, false, "the regular update went through first");
  assert.equal(json.preferences.marketing_opt_in, false);
});
