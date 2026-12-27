// Run: node --test scripts/test-ai-app-sign-in-sql.mjs
// The database rules of "Sign in with ClipDash" (supabase/migrations/20261228000001_ai_app_sign_in.sql).
// The cases below run on the in-memory version (scripts/fakeSignIn.mjs) that the route tests use. To run
// the same cases on the real SQL in a real Postgres, install @electric-sql/pglite outside the repo and:
//   PGLITE=/path/to/node_modules/@electric-sql/pglite/dist/index.js node --test scripts/test-ai-app-sign-in-sql.mjs
// PGlite runs one statement at a time. For calls that really run at the same moment, use a Postgres server
// (a throwaway one: it makes databases and roles) and the pg package, also outside the repo:
//   PG_URL=postgres://admin:pw@localhost:5433/postgres PG_MODULE=/path/to/node_modules/pg/lib/index.js node --test ...
// Do that after every change to the SQL file: reading it is not enough (the script before it had a mistake
// that only a real Postgres noticed).
import test, { after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { pathToFileURL } from "node:url";
import { root } from "./harness.mjs";
import { fakeSupabase } from "./fakeSupabase.mjs";
import { SIGN_IN_COLUMNS, SIGN_IN_RPCS, SIGN_IN_UNIQUE } from "./fakeSignIn.mjs";

const FILE = "supabase/migrations/20261228000001_ai_app_sign_in.sql";
const sql = () => fs.readFileSync(path.join(root, FILE), "utf8");
const uuid = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const SECOND = 1000, MINUTE = 60 * SECOND, HOUR = 60 * MINUTE, DAY = 24 * HOUR;
const [ME, MATE, TEAM, TEAM2, ACCOUNT, UPLOAD, UPLOAD2, GROUP] = [1, 2, 11, 12, 21, 31, 32, 41].map(uuid);
const REDIRECT = "https://claude.ai/api/mcp/auth_callback";
const RESOURCE = "https://clipdash.test/api/mcp";
const APP = "https://claude.ai/oauth/mcp-oauth-client-metadata";
const CHALLENGE = "C".repeat(43);
const SEEN = "a".repeat(32); // a content_version

/** What the cases need from a database: rpc, insert, update, select, and the database's clock. */
function memory() {
  const db = fakeSupabase({}, { columns: SIGN_IN_COLUMNS, unique: SIGN_IN_UNIQUE, rpcs: SIGN_IN_RPCS });
  const match = (where) => (r) => Object.entries(where).every(([k, v]) => r[k] === v);
  return {
    async rpc(name, p) {
      const { data, error } = await db.client.rpc(name, p);
      if (error) throw new Error(error.message);
      return Array.isArray(data) ? data[0] : data;
    },
    async insert(table, row) { (db.tables[table] ??= []).push({ ...row }); },
    async update(table, where, patch) { db.tables[table].filter(match(where)).forEach((r) => Object.assign(r, patch)); },
    async select(table, where = {}) { return structuredClone((db.tables[table] ?? []).filter(match(where))); },
    async at(ms) { return new Date(Date.now() + ms).toISOString(); },
  };
}

/** Stand-ins for what the earlier migrations and Supabase itself provide. */
const BASE = `
  create role anon; create role authenticated; create role service_role bypassrls;
  create schema if not exists auth;
  create table auth.users (id uuid primary key);
  create table public.teams (id uuid primary key, name text, plan text, plan_status text);
  create table public.uploads (id uuid primary key, team_id uuid references public.teams(id) on delete cascade);
  create table public.scheduled_posts (id uuid primary key default gen_random_uuid(), group_id uuid, team_id uuid, user_id uuid, upload_id uuid, provider text,
    platform_account_id uuid, status text not null default 'scheduled', scheduled_for timestamptz, privacy_status text,
    youtube_settings jsonb, tiktok_settings jsonb, pinterest_settings jsonb, created_at timestamptz not null default now());
  create table public.notification_preferences (user_id uuid primary key);
  grant all on all tables in schema public to anon, authenticated, service_role;
  grant usage on schema public to anon, authenticated, service_role;
  insert into auth.users values ('${ME}'), ('${MATE}');
  insert into public.teams values ('${TEAM}', 'Studio', 'team', 'active'), ('${TEAM2}', 'Other', 'team', 'active');
  insert into public.uploads values ('${UPLOAD}', '${TEAM}'), ('${UPLOAD2}', '${TEAM}');`;

/** The file as it was before it gained repeated_at and content_version: someone may have run that copy. */
const OLD = "0605176";
const oldSql = () => { try { return execFileSync("git", ["show", `${OLD}:${FILE}`], { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }); } catch { return null; } };
const LF = (t) => t.replace(/\r\n/g, "\n"), CRLF = (t) => LF(t).replace(/\n/g, "\r\n");
/** Rows of the old copy: a refresh token and a ticket without content_version, used and not. */
const OLD_ROWS = `insert into public.oauth_connections (id, team_id, user_id, client_id, client_name, redirect_host, allowed_account_ids, allow_chat_approval, consent_version, scope, resource, activated_at, expires_at)
    values ('${uuid(71)}', '${TEAM}', '${ME}', '${APP}', 'Claude', 'claude.ai', array['${ACCOUNT}'::uuid], true, 'v1', 'clipdash', '${RESOURCE}', now(), now() + interval '1 day');
  insert into public.oauth_tokens (token_hash, kind, connection_id, expires_at) values ('old-refresh', 'refresh', '${uuid(71)}', now() + interval '1 day');
  insert into public.oauth_chat_tickets (ticket_hash, user_id, team_id, connection_id, group_id) values ('old-ticket', '${ME}', '${TEAM}', '${uuid(71)}', '${GROUP}');`;
/** What is run, in order, on a database that has only the earlier scripts. */
const WAYS = {
  "once": () => [LF(sql())],
  "twice, then with Windows line endings": () => [LF(sql()), LF(sql()), CRLF(sql())],
  "only with Windows line endings": () => [CRLF(sql())],
  [`over the copy at ${OLD}`]: () => [LF(oldSql()), OLD_ROWS, LF(sql())],
  [`over the copy at ${OLD}, twice, with Windows line endings`]: () => [CRLF(oldSql()), OLD_ROWS, CRLF(sql()), CRLF(sql())],
};
const USUAL = () => [LF(sql()), CRLF(sql())];

let pgModule = null;
async function postgres(scripts = USUAL()) {
  pgModule ??= await import(pathToFileURL(path.resolve(process.env.PGLITE)).href);
  const pg = new pgModule.PGlite();
  await pg.exec(BASE);
  await pg.exec(fs.readFileSync(path.join(root, "supabase/migrations/20261209_api_v1.sql"), "utf8"));
  for (const text of scripts) await pg.exec(text);
  return onDatabase(pg);
}

/** `pg`: anything with query(text, values), which PGlite and the pg package's pool both have. */
function onDatabase(pg) {
  const plain = (row) => row && Object.fromEntries(Object.entries(row).map(([k, v]) => [k, v instanceof Date ? v.toISOString() : v]));
  const list = (o, from = 1) => Object.keys(o).map((k, i) => `${k} = $${i + from}`);
  return {
    pg,
    async rpc(name, p) {
      const { rows } = await pg.query(`select * from public.${name}(${Object.keys(p).map((k, i) => `${k} => $${i + 1}`).join(", ")})`, Object.values(p));
      return rows[0] && Object.keys(rows[0]).length === 1 && name in rows[0] ? rows[0][name] : plain(rows[0]);
    },
    async insert(table, row) {
      await pg.query(`insert into public.${table} (${Object.keys(row).join(", ")}) values (${Object.keys(row).map((_, i) => `$${i + 1}`).join(", ")})`, Object.values(row));
    },
    async update(table, where, patch) {
      const n = Object.keys(patch).length;
      await pg.query(`update public.${table} set ${list(patch).join(", ")} where ${list(where, n + 1).join(" and ")}`, [...Object.values(patch), ...Object.values(where)]);
    },
    async select(table, where = {}) {
      const { rows } = await pg.query(`select * from public.${table}${Object.keys(where).length ? ` where ${list(where).join(" and ")}` : ""}`, Object.values(where));
      return rows.map(plain);
    },
    async at(ms) { return (await pg.query(`select now() + make_interval(secs => $1) as t`, [ms / 1000])).rows[0].t.toISOString(); },
  };
}

/**
 * A new database on a real server. The scripts run as "app_owner", which is no superuser (as on Supabase),
 * the second time with Windows line endings; the calls go over 30 connections as service_role.
 */
let servers = 0;
const open = [];
async function server(scripts = USUAL()) {
  const { default: pgLib } = await import(pathToFileURL(path.resolve(process.env.PG_MODULE)).href);
  const name = `sign_in_${process.pid}_${++servers}`;
  const url = (database, user) => { const u = new URL(process.env.PG_URL); u.pathname = `/${database}`; if (user) { u.username = user; u.password = "local-only"; } return u.href; };
  const run = async (connectionString, ...texts) => { const c = new pgLib.Client({ connectionString }); await c.connect(); try { for (const t of texts) await c.query(t); } finally { await c.end(); } };
  const role = (r, more) => `do $x$ begin create role ${r} ${more}; exception when duplicate_object or unique_violation then null; end $x$`;
  await run(process.env.PG_URL, role("anon", ""), role("authenticated", ""), role("service_role", "login bypassrls password 'local-only'"), role("app_owner", "login nosuperuser createrole password 'local-only'"),
    "grant anon, authenticated, service_role to app_owner", `create database ${name} owner app_owner`);
  const [rolesLine, ...rest] = BASE.trim().split("\n");
  assert.match(rolesLine, /create role anon/);
  const isAuth = (l) => /auth\.users|schema if not exists auth/.test(l) && !/uploads values/.test(l);
  await run(url(name), ...rest.filter(isAuth), "grant usage on schema auth to app_owner, service_role", "grant select, references on auth.users to app_owner", "alter schema public owner to app_owner");
  const first = fs.readFileSync(path.join(root, "supabase/migrations/20261209_api_v1.sql"), "utf8");
  await run(url(name, "app_owner"), rest.filter((l) => !isAuth(l)).join("\n"), LF(first), ...scripts);
  await run(url(name), "do $x$ begin if (select rolsuper from pg_roles where rolname = 'app_owner') then raise exception 'app_owner is a superuser'; end if; end $x$");
  const pool = new pgLib.Pool({ connectionString: url(name, "service_role"), max: 30, idleTimeoutMillis: 0 });
  // Cases run one after another; one case makes two databases, so the one before stays open.
  open.push(pool);
  if (open.length > 2) await open.shift().end();
  await Promise.all(Array.from({ length: 30 }, () => pool.query("select pg_sleep(0.05)"))); // all thirty are connected before a case starts
  return onDatabase(pool);
}
after(() => Promise.all(open.map((p) => p.end())));

const upgradedEmpty = (make) => () => make([LF(oldSql()), LF(sql())]);
const real = [...(process.env.PGLITE ? [["on Postgres", postgres]] : []), ...(process.env.PG_URL ? [["on a Postgres server", server]] : [])];
const engines = [["in memory", memory], ...(process.env.PGLITE ? [["on Postgres", postgres]] : []), ...(process.env.PG_URL ? [["on a Postgres server", server]] : [])];

/** One app, one opened permission page. */
async function opened(make, over = {}) {
  const db = await make();
  await db.insert("oauth_clients", { client_id: APP, kind: "cimd", name: "Claude", redirect_uris: [REDIRECT] });
  let n = 0;
  db.request = async (more = {}) => {
    const hash = `request-${++n}`;
    await db.insert("oauth_requests", { request_hash: hash, browser_hash: "browser", client_id: APP, redirect_uri: REDIRECT, state: "s", code_challenge: CHALLENGE,
      scope: "clipdash", resource: RESOURCE, expires_at: await db.at(20 * MINUTE), ...more });
    return hash;
  };
  db.approve = (requestHash, more = {}) => db.rpc("oauth_approve", { p_request_hash: requestHash, p_browser_hash: "browser", p_user_id: ME, p_team_id: TEAM, p_client_name: "Claude",
    p_redirect_host: "claude.ai", p_mode: "prepare", p_account_ids: [ACCOUNT], p_consent_version: "v1", p_code_hash: `code-${requestHash}`, p_code_seconds: 60, p_connection_days: 365,
    p_max_connections: 10, ...more });
  db.redeem = (codeHash, tag = codeHash, more = {}) => db.rpc("oauth_redeem_code", { p_code_hash: codeHash, p_client_id: APP, p_redirect_uri: REDIRECT, p_challenge: CHALLENGE, p_resource: RESOURCE,
    p_access_hash: `access-${tag}`, p_refresh_hash: `refresh-${tag}`, p_access_seconds: 3600, p_refresh_days: 60, p_max_per_client: 5, ...more });
  db.refresh = (old, tag, more = {}) => db.rpc("oauth_refresh", { p_old_hash: old, p_client_id: APP, p_new_hash: `refresh-${tag}`, p_salt: `salt-${tag}`, p_access_hash: `access-${tag}`,
    p_access_seconds: 3600, p_refresh_days: 60, p_grace_seconds: 60, p_lost_hours: 24, ...more });
  db.access = (hash) => db.rpc("oauth_access", { p_access_hash: hash });
  /** A finished sign-in: { id, access: "access-<code>", refresh: "refresh-<code>" }. */
  db.connect = async (approveWith = {}) => {
    const code = `code-${await (async () => { const h = await db.request(); assert.equal((await db.approve(h, approveWith)).result, "ok"); return h; })()}`;
    const r = await db.redeem(code);
    assert.equal(r.result, "ok");
    return { id: r.connection_id, access: `access-${code}`, refresh: `refresh-${code}`, code };
  };
  db.connection = async (id) => (await db.select("oauth_connections", { id }))[0];
  Object.assign(db, over);
  return db;
}

const CASES = {
  "Allow answers a request once, for the browser that opened it, before it expires": async (make) => {
    const db = await opened(make);
    const h = await db.request();
    assert.equal((await db.approve(h, { p_browser_hash: "another" })).result, "gone");
    assert.equal((await db.approve("unknown")).result, "gone");
    const late = await db.request({ expires_at: await db.at(-SECOND) });
    assert.equal((await db.approve(late)).result, "gone");
    const ok = await db.approve(h);
    assert.equal(ok.result, "ok");
    assert.equal((await db.approve(h, { p_code_hash: "again" })).result, "gone");
    const c = await db.connection(ok.connection_id);
    assert.deepEqual([c.mode, c.allowed_account_ids, c.allow_chat_approval, c.consent_version, c.activated_at, c.scope, c.resource], ["prepare", [ACCOUNT], false, "v1", null, "clipdash", RESOURCE]);
    assert.ok(c.consented_at);
    assert.equal((await db.select("oauth_connections")).length, 1);
  },
  "twelve Allow presses at once make one connection": async (make) => {
    const db = await opened(make);
    const h = await db.request();
    const results = await Promise.all(Array.from({ length: 12 }, (_, i) => db.approve(h, { p_code_hash: `c${i}` })));
    assert.deepEqual(results.map((r) => r.result).sort(), [...Array(11).fill("gone"), "ok"]);
    assert.equal((await db.select("oauth_codes")).length, 1);
  },
  "a person has at most the given number of live connections in a workspace": async (make) => {
    const db = await opened(make);
    const a = await db.connect();
    await db.connect();
    const h = await db.request();
    assert.equal((await db.approve(h, { p_max_connections: 2 })).result, "limit");
    assert.equal((await db.approve(h, { p_max_connections: 2, p_team_id: TEAM2 })).result, "ok", "another workspace counts on its own, and the refused try did not use the request up");
    await db.update("oauth_connections", { id: a.id }, { revoked_at: await db.at(0) });
    assert.equal((await db.approve(await db.request(), { p_max_connections: 2 })).result, "ok");
  },
  "a code: wrong app, address, verifier or resource changes nothing, then the right one works": async (make) => {
    const db = await opened(make);
    const h = await db.request();
    await db.approve(h);
    for (const wrong of [{ p_client_id: "other" }, { p_redirect_uri: `${REDIRECT}/` }, { p_challenge: "X".repeat(43) }, { p_resource: "https://other.test/api/mcp" }, { p_challenge: null }, { p_client_id: null }, { p_resource: null }]) {
      assert.equal((await db.redeem(`code-${h}`, "x", wrong)).result, "invalid", JSON.stringify(wrong));
    }
    assert.equal((await db.select("oauth_tokens")).length, 0);
    assert.equal((await db.redeem(`code-${h}`, "x", { p_redirect_uri: null })).result, "ok");
  },
  "a code used twice, even at the same moment, gives tokens once and then ends the connection": async (make) => {
    const db = await opened(make);
    const h = await db.request();
    const { connection_id: id } = await db.approve(h);
    const results = await Promise.all(Array.from({ length: 12 }, (_, i) => db.redeem(`code-${h}`, `t${i}`)));
    assert.deepEqual(results.map((r) => r.result).sort(), [...Array(10).fill("invalid"), "ok", "replayed"]);
    assert.equal((await db.select("oauth_tokens")).length, 2);
    assert.equal((await db.connection(id)).revoked_reason, "code_reuse");
  },
  "an expired code, or one of an ended connection, gives nothing": async (make) => {
    const db = await opened(make);
    const [a, b] = [await db.request(), await db.request()];
    await db.approve(a);
    const { connection_id: id } = await db.approve(b);
    await db.update("oauth_codes", { code_hash: `code-${a}` }, { expires_at: await db.at(-SECOND) });
    await db.update("oauth_connections", { id }, { revoked_at: await db.at(0) });
    assert.equal((await db.redeem(`code-${a}`)).result, "invalid");
    assert.equal((await db.redeem(`code-${b}`)).result, "invalid");
  },
  "signing the same app in again and again drops the connections unused longest": async (make) => {
    const db = await opened(make);
    const made = [];
    for (let i = 0; i < 5; i++) {
      const c = await db.connect();
      await db.update("oauth_connections", { id: c.id }, { last_used_at: await db.at(-(10 - i) * HOUR) });
      made.push(c.id);
    }
    await db.connect();
    const reasons = [];
    for (const id of made) reasons.push((await db.connection(id)).revoked_reason);
    assert.deepEqual(reasons, ["replaced", null, null, null, null]);
  },
  "refresh: a new token each time; thirty at once all get the same next one": async (make) => {
    const db = await opened(make);
    const c = await db.connect();
    const results = await Promise.all(Array.from({ length: 30 }, (_, i) => db.refresh(c.refresh, `r${i}`)));
    assert.deepEqual(results.map((r) => r.result).sort(), ["ok", ...Array(29).fill("repeat")].sort());
    assert.equal(new Set(results.map((r) => r.salt)).size, 1, "one salt, so one next token");
    const next = (await db.select("oauth_tokens", { kind: "refresh" })).filter((t) => t.token_hash !== c.refresh);
    assert.equal(next.length, 1);
    assert.equal(next[0].token_hash, `refresh-${results[0].salt.slice(5)}`);
    assert.equal((await db.connection(c.id)).revoked_at, null);
    for (let i = 0; i < 30; i++) assert.ok(await db.access(`access-r${i}`), "every one of the thirty answers works");
  },
  "refresh: a lost answer can be asked for again for a day, but not once something from it was used": async (make) => {
    const db = await opened(make);
    const c = await db.connect();
    await db.refresh(c.refresh, "n1");
    await db.update("oauth_tokens", { token_hash: c.refresh }, { rotated_at: await db.at(-20 * HOUR) });
    assert.deepEqual(await db.refresh(c.refresh, "n2").then((r) => [r.result, r.salt]), ["repeat", "salt-n1"]);
    assert.ok(await db.access("access-n2"));
    await db.update("oauth_tokens", { token_hash: c.refresh }, { repeated_at: await db.at(-2 * MINUTE) });
    assert.equal((await db.refresh(c.refresh, "n3")).result, "reused");
    assert.deepEqual([(await db.connection(c.id)).revoked_reason, (await db.refresh("refresh-n1", "n4")).result], ["token_reuse", "invalid"]);
  },
  "refresh: a thief who refreshed first and keeps quiet loses the token when the real app comes back, and the app carries on": async (make) => {
    const db = await opened(make);
    const c = await db.connect();
    assert.equal((await db.refresh(c.refresh, "thief")).result, "ok"); // never used, so nothing gives it away
    await db.update("oauth_tokens", { token_hash: c.refresh }, { rotated_at: await db.at(-50 * MINUTE) });
    assert.deepEqual(await db.refresh(c.refresh, "app").then((r) => [r.result, r.salt]), ["repeat", "salt-thief"]);
    assert.equal(await db.access("access-thief"), undefined, "the thief's token is refused");
    assert.ok(await db.access("access-app"), "the app's works");
    // The thief can only go on with a refresh token whose successor the app is using, which ends the connection.
    await db.update("oauth_tokens", { token_hash: c.refresh }, { rotated_at: await db.at(-55 * MINUTE), repeated_at: await db.at(-5 * MINUTE) });
    assert.equal((await db.refresh(c.refresh, "thief2")).result, "reused");
  },
  "refresh: after a lost answer, two windows of the app that ask together both keep working": async (make) => {
    const db = await opened(make);
    const c = await db.connect();
    await db.refresh(c.refresh, "lost");
    await db.update("oauth_tokens", { token_hash: c.refresh }, { rotated_at: await db.at(-18 * MINUTE) });
    assert.equal((await db.refresh(c.refresh, "w1")).result, "repeat");
    assert.ok(await db.access("access-w1"));
    assert.equal((await db.refresh(c.refresh, "w2")).result, "repeat", "a moment later, with the first answer already in use");
    for (const w of ["w1", "w2"]) assert.ok(await db.access(`access-${w}`), w);
    assert.equal((await db.connection(c.id)).revoked_at, null);
    const both = await opened(make);
    const d = await both.connect();
    await both.refresh(d.refresh, "lost");
    await both.update("oauth_tokens", { token_hash: d.refresh }, { rotated_at: await both.at(-18 * MINUTE) });
    const at = await Promise.all(Array.from({ length: 10 }, (_, i) => both.refresh(d.refresh, `p${i}`)));
    assert.deepEqual(at.map((r) => r.result), Array(10).fill("repeat"));
    for (let i = 0; i < 10; i++) assert.ok(await both.access(`access-p${i}`), `asked at the same moment: ${i}`);
    assert.equal(await both.access("access-lost"), undefined);
  },
  "refresh: a thief who keeps asking cannot keep the short window open until the app comes back": async (make) => {
    const db = await opened(make);
    const c = await db.connect();
    await db.refresh(c.refresh, "t0");
    const later = async (ms) => {
      const [t] = await db.select("oauth_tokens", { token_hash: c.refresh });
      const back = (v) => v && new Date(Date.parse(v) - ms).toISOString();
      await db.update("oauth_tokens", { token_hash: c.refresh }, { rotated_at: back(t.rotated_at), repeated_at: back(t.repeated_at) });
    };
    for (let i = 1; i <= 40; i++) { await later(50 * SECOND); assert.equal((await db.refresh(c.refresh, `t${i}`)).result, "repeat"); }
    await later(30 * SECOND);
    assert.equal((await db.refresh(c.refresh, "app")).result, "repeat");
    for (let i = 0; i <= 40; i++) assert.equal(await db.access(`access-t${i}`), undefined, `t${i}`);
    assert.ok(await db.access("access-app"));
  },
  "refresh: an old token after its successor was used, or after a day, is theft": async (make) => {
    for (const prepare of [
      async (db, c) => { await db.refresh("refresh-n1", "n2"); await db.update("oauth_tokens", { token_hash: c.refresh }, { rotated_at: await db.at(-2 * MINUTE) }); },
      async (db, c) => { await db.update("oauth_tokens", { token_hash: c.refresh }, { rotated_at: await db.at(-25 * HOUR) }); },
    ]) {
      const db = await opened(make);
      const c = await db.connect();
      await db.refresh(c.refresh, "n1");
      await prepare(db, c);
      assert.equal((await db.refresh(c.refresh, "x")).result, "reused");
      assert.equal((await db.connection(c.id)).revoked_reason, "token_reuse");
      assert.ok((await db.access("access-n1")).revoked_at, "the tokens already given out stop too");
    }
  },
  "refresh: another app's token, an access token, an expired one and an ended connection are refused and change nothing": async (make) => {
    const db = await opened(make);
    const c = await db.connect();
    assert.equal((await db.refresh(c.refresh, "x", { p_client_id: "other" })).result, "invalid");
    assert.equal((await db.refresh(c.refresh, "x", { p_client_id: null })).result, "invalid");
    assert.equal((await db.refresh(c.access, "x")).result, "invalid");
    assert.equal((await db.refresh("unknown", "x")).result, "invalid");
    assert.equal(await db.access(c.refresh), undefined, "a refresh token is not an access token");
    await db.update("oauth_tokens", { token_hash: c.refresh }, { expires_at: await db.at(-SECOND) });
    assert.equal((await db.refresh(c.refresh, "x")).result, "invalid");
    await db.update("oauth_tokens", { token_hash: c.refresh }, { expires_at: await db.at(DAY) });
    await db.update("oauth_connections", { id: c.id }, { revoked_at: await db.at(0) });
    assert.equal((await db.refresh(c.refresh, "x")).result, "invalid");
    assert.equal((await db.select("oauth_tokens")).length, 2);
  },
  "no token outlives its connection": async (make) => {
    const db = await opened(make);
    const c = await db.connect({ p_connection_days: 1 });
    const end = Date.parse((await db.connection(c.id)).expires_at);
    for (const t of await db.select("oauth_tokens")) assert.ok(Date.parse(t.expires_at) <= end, t.kind);
    await db.refresh(c.refresh, "n1");
    for (const t of await db.select("oauth_tokens")) assert.ok(Date.parse(t.expires_at) <= end, t.kind);
  },
  "an access token gives its connection, notes its use, and says when the app is blocked": async (make) => {
    const db = await opened(make);
    const c = await db.connect();
    assert.equal(await db.access("unknown"), undefined);
    const a = await db.access(c.access);
    assert.deepEqual([a.connection_id, a.user_id, a.team_id, a.client_id, a.client_name, a.mode, a.allowed_account_ids, a.resource, a.revoked_at, a.client_blocked],
      [c.id, ME, TEAM, APP, "Claude", "prepare", [ACCOUNT], RESOURCE, null, false]);
    assert.ok((await db.connection(c.id)).last_used_at);
    assert.ok((await db.select("oauth_tokens", { token_hash: c.access }))[0].used_at);
    await db.update("oauth_clients", { client_id: APP }, { blocked_at: await db.at(0) });
    assert.equal((await db.access(c.access)).client_blocked, true);
  },
  "a chat ticket works once, for exactly what it was made for": async (make) => {
    const db = await opened(make);
    const c = await db.connect();
    const other = await db.connect();
    const ticket = async (hash, more = {}) => db.insert("oauth_chat_tickets", { ticket_hash: hash, user_id: ME, team_id: TEAM, connection_id: c.id, upload_id: UPLOAD, group_id: null, content_version: SEEN, expires_at: await db.at(15 * MINUTE), ...more });
    const claim = (hash, more = {}) => db.rpc("oauth_chat_ticket_claim", { p_ticket_hash: hash, p_user_id: ME, p_team_id: TEAM, p_connection_id: c.id, p_upload_id: UPLOAD, p_group_id: null, p_content_version: SEEN, ...more });
    await ticket("t1");
    assert.equal(await claim("t1"), false, "the person has not allowed approving in the chat");
    for (const id of [c.id, other.id]) await db.update("oauth_connections", { id }, { allow_chat_approval: true });
    for (const wrong of [{ p_user_id: MATE }, { p_team_id: TEAM2 }, { p_connection_id: other.id }, { p_upload_id: UPLOAD2 }, { p_group_id: GROUP }, { p_upload_id: null }, { p_connection_id: uuid(99) }, { p_content_version: "b".repeat(32) }, { p_content_version: null }]) {
      assert.equal(await claim("t1", wrong), false, JSON.stringify(wrong));
    }
    assert.equal(await claim("t2"), false, "unknown");
    const results = await Promise.all(Array.from({ length: 12 }, () => claim("t1")));
    assert.equal(results.filter(Boolean).length, 1);
    await ticket("t3", { expires_at: await db.at(-SECOND) });
    assert.equal(await claim("t3"), false, "expired");
    await ticket("t4", { upload_id: null, group_id: GROUP });
    assert.equal(await claim("t4", { p_upload_id: null, p_group_id: GROUP }), true, "a group alone");
    await ticket("t5");
    await db.update("oauth_connections", { id: c.id }, { mode: "read" });
    assert.equal(await claim("t5"), false, "read only");
    await db.update("oauth_connections", { id: c.id }, { mode: "prepare", revoked_at: await db.at(0) });
    assert.equal(await claim("t5"), false, "disconnected");
  },
};

for (const [engine, make] of engines) for (const [name, run] of Object.entries(CASES)) test(`${engine}: ${name}`, () => run(make));

/** Everything about our tables and functions that matters, in a fixed order; not the order of the columns. */
const CATALOG = {
  columns: "select table_name, column_name, data_type, is_nullable, column_default from information_schema.columns where table_schema = 'public' and (table_name like 'oauth%' or column_name in ('created_by_connection_id', 'connection_id')) order by 1, 2",
  constraints: "select conrelid::regclass::text as t, conname, pg_get_constraintdef(oid) as def from pg_constraint where conrelid::regclass::text like '%oauth%' order by 1, 2",
  indexes: "select tablename, indexname, indexdef from pg_indexes where schemaname = 'public' and tablename like 'oauth%' order by 1, 2",
  functions: "select p.oid::regprocedure::text as f, pg_get_function_result(p.oid) as r, md5(replace(p.prosrc, chr(13), '')) as body, p.prosecdef, p.proconfig::text as conf, (select string_agg(a::text, ',' order by a::text) from unnest(p.proacl) a) as acl from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname like 'oauth%' order by 1",
  rights: "select relname, relrowsecurity, (select string_agg(a::text, ',' order by a::text) from unnest(relacl) a) as acl from pg_class where relkind = 'r' and relname like 'oauth%' order by 1",
};
const old = oldSql();
for (const [engine, make] of real) for (const [way, scripts] of Object.entries(WAYS)) {
  test(`${engine}: run ${way}, the database is the same as after one run on a new one`, { skip: way.includes(OLD) && !old && `the git history has no ${OLD}` }, async () => {
    const catalog = async (db) => Object.fromEntries(await Promise.all(Object.entries(CATALOG).map(async ([k, q]) => [k, (await db.pg.query(q)).rows])));
    const db = await make(scripts());
    const got = await catalog(db);
    assert.deepEqual(got, await catalog(await make(WAYS.once())));
    assert.equal(got.functions.length, Object.keys(SIGN_IN_RPCS).length, "no older version of a function is left to call");
    if (!way.includes(OLD)) return;
    // What was there stays, and the ticket from before, bound to no content, can never be used.
    assert.deepEqual((await db.select("oauth_tokens")).map((t) => [t.token_hash, t.repeated_at]), [["old-refresh", null]]);
    const [t] = await db.select("oauth_chat_tickets");
    assert.ok(t.used_at);
    for (const v of [t.content_version, SEEN, null]) {
      assert.equal(await db.rpc("oauth_chat_ticket_claim", { p_ticket_hash: "old-ticket", p_user_id: ME, p_team_id: TEAM, p_connection_id: uuid(71), p_upload_id: null, p_group_id: GROUP, p_content_version: v }), false);
    }
  });
}
// The rules that use the two new columns, on a database that was brought up to date.
for (const [engine, make] of real) for (const name of Object.keys(CASES).filter((n) => /^refresh|chat ticket/.test(n))) {
  test(`${engine}, over the copy at ${OLD}: ${name}`, { skip: !old && `the git history has no ${OLD}` }, () => CASES[name](upgradedEmpty(make)));
}

test("on Postgres: rights, rules on the rows, and what goes when a login or a workspace is deleted", { skip: !process.env.PGLITE && "set PGLITE to run it" }, async () => {
  const db = await opened(postgres);
  const { pg } = db;
  const tables = Object.keys(SIGN_IN_COLUMNS);
  const { rows: rls } = await pg.query("select relname, relrowsecurity from pg_class where relname = any($1) order by 1", [tables]);
  assert.deepEqual(rls.map((r) => r.relrowsecurity), tables.map(() => true));
  assert.equal((await pg.query("select 1 from pg_policies where tablename = any($1)", [tables])).rows.length, 0);
  for (const role of ["anon", "authenticated"]) {
    for (const t of tables) for (const right of ["select", "insert", "update", "delete"]) {
      assert.equal((await pg.query("select has_table_privilege($1, $2, $3) as x", [role, `public.${t}`, right])).rows[0].x, false, `${role} ${right} ${t}`);
    }
  }
  const { rows: functions } = await pg.query("select oid, proname, prosecdef, proconfig from pg_proc where proname like 'oauth\\_%'");
  assert.deepEqual(functions.map((f) => f.proname).sort(), Object.keys(SIGN_IN_RPCS).sort(), "one version of each function, also after a second run");
  for (const f of functions) {
    assert.ok(f.prosecdef);
    assert.deepEqual(f.proconfig, ['search_path=""'], f.proname);
    for (const [role, may] of [["anon", false], ["authenticated", false], ["service_role", true]]) {
      assert.equal((await pg.query("select has_function_privilege($1, $2::oid, 'execute') as x", [role, f.oid])).rows[0].x, may, `${role} ${f.proname}`);
    }
  }
  // The columns the tests and the app name are the columns there are.
  for (const t of tables) {
    const { rows } = await pg.query("select column_name from information_schema.columns where table_schema = 'public' and table_name = $1", [t]);
    assert.deepEqual(rows.map((r) => r.column_name).sort(), [...SIGN_IN_COLUMNS[t]].sort(), t);
  }
  // As the server's role, not as the owner: the whole path works.
  await pg.exec("set role service_role");
  const c = await db.connect();
  assert.ok(await db.access(c.access));
  await pg.exec("reset role");

  await assert.rejects(pg.query("insert into public.oauth_chat_tickets (ticket_hash, user_id, team_id, connection_id, content_version) values ('x', $1, $2, $3, $4)", [ME, TEAM, c.id, SEEN]), /check constraint/, "bound to nothing");
  await assert.rejects(pg.query("insert into public.oauth_chat_tickets (ticket_hash, user_id, team_id, connection_id, upload_id, content_version, expires_at) values ('x', $1, $2, $3, $4, $5, now() + interval '2 hours')", [ME, TEAM, c.id, UPLOAD, SEEN]), /check constraint/, "too long");
  await assert.rejects(pg.query("update public.oauth_connections set allowed_account_ids = '{}'"), /check constraint/, "no accounts");
  await assert.rejects(pg.query("update public.oauth_connections set mode = 'all'"), /check constraint/);
  await assert.rejects(pg.query("insert into public.oauth_chat_tickets (ticket_hash, user_id, team_id, connection_id, upload_id) values ('x', $1, $2, $3, $4)", [ME, TEAM, c.id, UPLOAD]), /not-null constraint/, "without what was shown");
  await assert.rejects(pg.query("insert into public.oauth_chat_tickets (ticket_hash, user_id, team_id, connection_id, upload_id, content_version) values ('x', $1, $2, $3, $4, 'v1')", [ME, TEAM, c.id, UPLOAD]), /check constraint/, "not a content version");
  await pg.query("insert into public.oauth_chat_tickets (ticket_hash, user_id, team_id, connection_id, upload_id, content_version) values ('x', $1, $2, $3, $4, $5)", [ME, TEAM, c.id, UPLOAD, SEEN]);
  const { rows: [ticket] } = await pg.query("select expires_at - created_at = interval '15 minutes' as ok from public.oauth_chat_tickets");
  assert.equal(ticket.ok, true);

  await pg.query("delete from auth.users where id = $1", [ME]);
  for (const t of ["oauth_connections", "oauth_codes", "oauth_tokens", "oauth_chat_tickets"]) assert.equal((await db.select(t)).length, 0, t);
  await db.connect({ p_user_id: MATE });
  await pg.query("delete from public.teams where id = $1", [TEAM]);
  for (const t of ["oauth_connections", "oauth_codes", "oauth_tokens"]) assert.equal((await db.select(t)).length, 0, t);
});

test("the SQL file is one transaction, plain ASCII, needs the earlier script, and adds only empty columns to existing tables", () => {
  const text = sql();
  assert.match(text, /^begin;$/m);
  assert.match(text, /^commit;\s*$/m);
  assert.doesNotMatch(text, /[^\x00-\x7f]/);
  assert.doesNotMatch(text, /create policy/i);
  assert.deepEqual([...text.matchAll(/^alter table (.+);$/gm)].map((m) => m[1].replace(/\s+/g, " ")),
    ["public.oauth_tokens add column if not exists repeated_at timestamptz",
      "public.oauth_chat_tickets add column if not exists content_version text check (content_version ~ '^[0-9a-f]{32}$')", "public.oauth_chat_tickets alter column content_version set not null",
      "public.scheduled_posts add column if not exists created_by_connection_id uuid", "public.api_audit_log add column if not exists connection_id uuid"]);
  for (const t of Object.keys(SIGN_IN_COLUMNS)) assert.match(text, new RegExp(`create table if not exists public\\.${t} \\(`), t);
  assert.equal((text.match(/security definer set search_path = ''/g) ?? []).length, Object.keys(SIGN_IN_RPCS).length);
  assert.doesNotMatch(text, /\bif\s+case\b/i, "CASE inside IF needs parentheses");
});
