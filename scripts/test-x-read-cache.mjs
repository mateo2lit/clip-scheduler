// Run: node --test scripts/test-x-read-cache.mjs
// X charges per post read, so its answers are reused for a few hours. Without the table (it is
// optional) every visit reads X, exactly as before.
import test from "node:test";
import assert from "node:assert/strict";
import { loadModule, loadTs, nextServer, teamAuthAs } from "./harness.mjs";
import * as settle from "../src/lib/settleProviders.ts";
import * as deadline from "../src/lib/withDeadline.ts";
import * as coverageModule from "../src/lib/commentCoverage.ts";

const plain = (v) => JSON.parse(JSON.stringify(v));
const HOUR = 3_600_000;
const ACCOUNT = { id: "x1", team_id: "t1", provider: "x", refresh_token: "r", platform_user_id: "9", profile_name: "Me" };

/** A database with the cache table, or one that answers for it the way PostgREST does when it is missing. */
function database({ table = "present", saveFails = false } = {}) {
  const rows = [];
  const missing = { data: null, error: { code: "PGRST205", message: "Could not find the table 'public.x_read_cache' in the schema cache" } };
  const client = {
    from(name) {
      if (name === "platform_accounts") {
        const q = { select: () => q, eq: () => q, in: async () => ({ data: [ACCOUNT], error: null }) };
        return q;
      }
      assert.equal(name, "x_read_cache");
      if (table === "unreachable") throw new Error("fetch failed");
      const match = [];
      const q = {
        select: () => q,
        eq: (col, v) => (match.push((r) => r[col] === v), q),
        maybeSingle: async () => (table === "missing" ? missing : { data: rows.find((r) => match.every((f) => f(r))) ?? null, error: null }),
        upsert: async (row, { onConflict }) => {
          assert.equal(onConflict, "platform_account_id,kind");
          if (table === "missing") return missing;
          if (saveFails) return { error: { message: "timeout" } };
          const at = rows.findIndex((r) => r.platform_account_id === row.platform_account_id && r.kind === row.kind);
          rows.splice(at < 0 ? rows.length : at, at < 0 ? 0 : 1, plain(row));
          return { error: null };
        },
        delete: () => ({ lt: async (col, v) => {
          assert.notEqual(table, "missing", "nothing to clean without a table");
          for (let i = rows.length; i--; ) if (rows[i][col] < v) rows.splice(i, 1);
          return { error: null };
        } }),
      };
      return q;
    },
  };
  return { client, rows };
}

const { cachedXRead } = loadTs("src/lib/xReadCache.ts");
const reader = (answer = {}) => {
  let reads = 0;
  return { load: async () => (reads++, { metrics: [reads], errors: [], ...answer }), reads: () => reads };
};

test("an answer is reused until it is too old", async () => {
  const { client, rows } = database();
  const x = reader();
  const read = () => cachedXRead(client, "x1", "metrics:60d", 6 * HOUR, x.load);
  assert.deepEqual(plain(await read()), { metrics: [1], errors: [] });
  const again = plain(await read());
  assert.deepEqual(again.metrics, [1]);
  assert.equal(again.checkedAt, rows[0].fetched_at);
  assert.equal(x.reads(), 1);
  rows[0].fetched_at = new Date(Date.now() - 7 * HOUR).toISOString();
  assert.deepEqual(plain(await read()).metrics, [2]);
  assert.equal(rows.length, 1);
});

test("accounts and periods don't share answers", async () => {
  const { client, rows } = database();
  const x = reader();
  await cachedXRead(client, "x1", "metrics:60d", HOUR, x.load);
  await cachedXRead(client, "x2", "metrics:60d", HOUR, x.load);
  await cachedXRead(client, "x1", "metrics:365d", HOUR, x.load);
  assert.equal(x.reads(), 3);
  assert.equal(rows.length, 3);
});

test("an incomplete answer is shown but not kept", async () => {
  const { client, rows } = database();
  const x = reader({ errors: ["X: HTTP 503"] });
  assert.deepEqual(plain(await cachedXRead(client, "x1", "k", HOUR, x.load)).errors, ["X: HTTP 503"]);
  assert.equal(rows.length, 0);
});

test("without the table, or when it can't be reached, every call reads X", async () => {
  for (const options of [{ table: "missing" }, { table: "unreachable" }, { saveFails: true }]) {
    const x = reader();
    const { client } = database(options);
    for (const n of [1, 2]) assert.deepEqual(plain(await cachedXRead(client, "x1", "k", HOUR, x.load)), { metrics: [n], errors: [] });
  }
});

test("copies from other accounts that nobody came back for are removed", async () => {
  const { client, rows } = database();
  rows.push({ platform_account_id: "gone", kind: "k", payload: { errors: [] }, fetched_at: new Date(Date.now() - 25 * HOUR).toISOString() });
  await cachedXRead(client, "x1", "k", HOUR, reader().load);
  assert.deepEqual(rows.map((r) => r.platform_account_id), ["x1"]);
});

// ── In the two routes ──

function routes(db, { tokenFails = false } = {}) {
  const calls = { token: 0, list: 0, read: 0 };
  const mocks = {
    "next/server": nextServer,
    "@/lib/supabaseAdmin": { supabaseAdmin: db },
    "@/lib/teamAuth": teamAuthAs({ userId: "u", teamId: "t1", role: "owner" }),
    "@/lib/recentPlatformPosts": { fetchRecentXPosts: async () => (calls.list++, { posts: [{ id: "1", platform_post_id: "1", title: "t" }], truncated: false, oldest: "2026-12-20T00:00:00Z" }) },
    "@/lib/metricsFetchers": { fetchXMetrics: async () => (calls.read++, { metrics: [{ videoId: "1", platform: "x", views: 5, likes: 1, comments: 0, postedAt: "2026-12-20T00:00:00Z" }] }) },
    "@/lib/commentFetchers": { fetchXComments: async () => (calls.read++, { comments: [{ id: "c", platform: "x", publishedAt: "2026-12-21T00:00:00Z" }] }) },
    "@/lib/x": { getXAccessToken: () => {} },
    "@/lib/tiktok": {},
    "@/lib/freshAccountToken": { freshAccountToken: async () => { calls.token++; if (tokenFails) throw new Error("revoked"); return "tok"; } },
    "@/lib/settleProviders": settle,
    "@/lib/withDeadline": deadline,
    "@/lib/commentCoverage": coverageModule,
    "@/lib/xReadCache": loadTs("src/lib/xReadCache.ts"),
  };
  const get = (file, query) => async () => {
    const { exports } = loadModule(file, mocks);
    return (await exports.GET(new Request(`https://clipdash.test/${query}`))).json();
  };
  return { calls, metrics: get("src/app/api/analytics/metrics/route.ts", "?range=2m"), comments: get("src/app/api/comments/route.ts", "?range=7d") };
}

test("a second visit to analytics or comments doesn't ask X again, and says so", async () => {
  const { client } = database();
  const r = routes(client);
  for (const page of ["metrics", "comments"]) {
    const before = { ...r.calls };
    const first = await r[page]();
    const second = await r[page]();
    assert.deepEqual(second[page], first[page]);
    assert.equal(second[page].length, 1);
    assert.deepEqual(r.calls, { token: before.token + 1, list: before.list + 1, read: before.read + 1 }, page);
    if (page === "metrics") {
      assert.equal(first.coverage[0].checkedAt, undefined);
      assert.ok(second.coverage[0].checkedAt);
      assert.equal(second.coverage[0].posts, 1);
    } else {
      assert.match(second.coverage.join(), /checked within the last hour/);
      assert.doesNotMatch(first.coverage.join(), /last hour/);
    }
  }
});

test("both routes read X on every visit while the table is missing", async () => {
  const r = routes(database({ table: "missing" }).client);
  for (const page of ["metrics", "metrics", "comments", "comments"]) {
    const body = await r[page]();
    assert.equal(body[page].length, 1);
    assert.deepEqual(body.errors, []);
  }
  assert.deepEqual(r.calls, { token: 4, list: 4, read: 4 });
});

test("a failed X sign-in is still reported", async () => {
  const r = routes(database().client, { tokenFails: true });
  assert.match((await r.metrics()).errors[0], /X \(Me\): ClipDash couldn't sign in/);
  assert.match((await r.comments()).errors[0], /couldn't sign in to X/);
});
