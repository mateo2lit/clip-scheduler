// Run: node --test scripts/test-api-v1-rate-limit.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { callRoute } from "./harness.mjs";
import { makeDb, loadService, testActor, plain, ENV } from "./apiFixtures.mjs";

function handlerModule(db, actorImpl = async () => testActor()) {
  return loadService("src/lib/apiV1/handler.ts", db, { mocks: { "@/lib/auth/actor": { resolveActor: actorImpl, actorKey: (a) => `key:${a.keyId}`,
    requestMeta: () => ({ ip: null, userAgent: null, requestId: "req-x" }) } } });
}

test("success carries X-Request-Id and the rate-limit headers", async () => {
  const { apiRoute } = handlerModule(makeDb());
  const res = await callRoute(apiRoute({}, async () => ({ data: { hello: 1 } })));
  assert.equal(res.status, 200);
  assert.deepEqual(res.body, { ok: true, data: { hello: 1 } });
  assert.match(res.headers.get("x-request-id"), /^[0-9a-f-]{36}$/);
  assert.deepEqual([res.headers.get("x-ratelimit-limit"), res.headers.get("x-ratelimit-remaining")], ["120", "119"]);
  assert.equal(res.headers.get("x-ratelimit-reset"), String(Date.parse("2026-12-09T12:01:00.000Z") / 1000));
});

test("REST routes resolve the actor on the rest channel", async () => {
  const seen = [];
  const { apiRoute } = handlerModule(makeDb(), async (_req, channel) => { seen.push(channel); return testActor({ channel }); });
  let got;
  await callRoute(apiRoute({}, async ({ actor }) => { got = actor.channel; return { data: {} }; }));
  assert.deepEqual([seen, got], [["rest"], "rest"]);
});

test("the handler's actor carries the response's request id; status and headers pass through", async () => {
  const { apiRoute } = handlerModule(makeDb());
  let seen;
  const res = await callRoute(apiRoute({}, async ({ actor, requestId }) => { seen = [actor.requestId, requestId]; return { data: {}, status: 201, headers: { "Idempotent-Replayed": "true" } }; }));
  assert.equal(res.status, 201);
  assert.equal(res.headers.get("idempotent-replayed"), "true");
  assert.deepEqual(seen, [res.headers.get("x-request-id"), res.headers.get("x-request-id")]);
});

test("the 121st request in a minute is refused before the handler runs", async () => {
  const { apiRoute } = handlerModule(makeDb());
  let calls = 0;
  const route = apiRoute({}, async () => { calls += 1; return { data: {} }; });
  for (let i = 0; i < 120; i++) assert.equal((await callRoute(route)).status, 200);
  const res = await callRoute(route);
  assert.equal(res.status, 429);
  assert.equal(res.body.error.code, "rate_limited");
  assert.match(res.body.error.message, /120 requests per minute/);
  assert.equal(res.headers.get("retry-after"), "60");
  assert.deepEqual([res.headers.get("x-ratelimit-limit"), res.headers.get("x-ratelimit-remaining")], ["120", "0"]);
  assert.equal(calls, 120);
});

test("429s are not audit-logged", async () => {
  const db = makeDb();
  const { apiRoute } = handlerModule(db);
  const route = apiRoute({ write: true }, async () => ({ data: {} }));
  for (let i = 0; i < 31; i++) await callRoute(route, { method: "POST" });
  assert.equal(db.tables.api_audit_log.length, 0);
});

test("writes have their own 30 per minute", async () => {
  const { apiRoute } = handlerModule(makeDb());
  const route = apiRoute({ write: true }, async () => ({ data: {} }));
  for (let i = 0; i < 30; i++) await callRoute(route, { method: "POST" });
  const res = await callRoute(route, { method: "POST" });
  assert.equal(res.status, 429);
  assert.equal(res.headers.get("x-ratelimit-limit"), "30");
});

test("a service-level rate_limited (e.g. upload tickets) gets that bucket's headers", async () => {
  const db = makeDb();
  const limits = loadService("src/lib/services/limits.ts", db);
  const { apiRoute } = handlerModule(db);
  for (let i = 0; i < 30; i++) limits.enforce(await limits.rateLimit("key:k", "upload_tickets"), "upload_tickets");
  const route = apiRoute({ write: true }, async () => { limits.enforce(await limits.rateLimit("key:k", "upload_tickets"), "upload_tickets"); return { data: {} }; });
  const res = await callRoute(route, { method: "POST" });
  assert.deepEqual([res.status, res.body.error.code], [429, "rate_limited"]);
  assert.match(res.body.error.message, /30 upload tickets per hour/);
  assert.deepEqual([res.headers.get("x-ratelimit-limit"), res.headers.get("x-ratelimit-remaining"), res.headers.get("retry-after")], ["30", "0", "3600"]);
});

test("rateHeaders picks the result with the lowest remaining", () => {
  const { rateHeaders } = handlerModule(makeDb());
  const r = (limit, remaining, resetAt) => ({ allowed: true, limit, remaining, resetAt, retryAfter: 0 });
  assert.deepEqual(plain(rateHeaders([r(120, 100, "2026-12-09T12:01:00.000Z"), r(30, 4, "2026-12-09T12:01:00.000Z")])),
    { "X-RateLimit-Limit": "30", "X-RateLimit-Remaining": "4", "X-RateLimit-Reset": String(Date.parse("2026-12-09T12:01:00.000Z") / 1000) });
  assert.deepEqual(plain(rateHeaders([])), {});
});

test("ApiError maps to its status; unexpected errors become internal_error without leaking", async () => {
  const db = makeDb();
  const m = handlerModule(db);
  const { ApiError } = loadService("src/lib/apiV1/errors.ts", db);
  const nf = await callRoute(m.apiRoute({}, async () => { throw new ApiError("post_not_found", { post_id: "p1" }); }));
  assert.deepEqual([nf.status, nf.body.error.code], [404, "post_not_found"]);
  assert.equal(nf.headers.get("x-ratelimit-limit"), "120");
  const boom = await callRoute(m.apiRoute({}, async () => { throw new Error("secret stack detail"); }));
  assert.equal(boom.status, 500);
  assert.equal(boom.body.error.code, "internal_error");
  assert.ok(boom.body.error.message.includes(boom.headers.get("x-request-id")));
  assert.ok(!JSON.stringify(boom.body).includes("secret stack detail"));
});

test("rate-limit database down: reads go through, writes get 503 rate_limit_unavailable before the handler runs", async () => {
  const db = makeDb();
  db.client.rpc = async () => ({ data: null, error: { message: "connection refused" } });
  const { apiRoute } = handlerModule(db);
  let writes = 0;
  const read = await callRoute(apiRoute({}, async () => ({ data: { ok: 1 } })));
  assert.equal(read.status, 200);
  assert.equal(read.headers.get("x-ratelimit-limit"), null);
  const write = await callRoute(apiRoute({ write: true }, async () => { writes += 1; return { data: {} }; }), { method: "POST" });
  assert.deepEqual([write.status, write.body.error.code, writes], [503, "rate_limit_unavailable", 0]);
  assert.match(write.body.error.message, /try again in a few seconds/i);
  assert.equal(write.headers.get("retry-after"), "5");
  const limits = loadService("src/lib/services/limits.ts", db);
  for (const bucket of ["upload_tickets", "posts", "drop_ticket", "drop_ip"]) {
    await assert.rejects(limits.rateLimit("key:k", bucket), (e) => e.code === "rate_limit_unavailable" && e.status === 503, bucket);
  }
  assert.equal((await limits.rateLimit("user:u", "approval_email")).allowed, true);
  db.client.rpc = async () => { throw new Error("network down"); };
  await assert.rejects(limits.rateLimit("key:k", "write"), (e) => e.code === "rate_limit_unavailable");
  assert.equal((await limits.rateLimit("key:k", "all")).allowed, true);
});

test("an auth failure is an envelope with X-Request-Id and no rate headers", async () => {
  const db = makeDb();
  const { ApiError } = loadService("src/lib/apiV1/errors.ts", db);
  const { apiRoute } = handlerModule(db, async () => { throw new ApiError("unauthorized", { reason: "missing" }); });
  const res = await callRoute(apiRoute({}, async () => ({ data: {} })));
  assert.deepEqual([res.status, res.body.error.code], [401, "unauthorized"]);
  assert.ok(res.headers.get("x-request-id"));
  assert.equal(res.headers.get("x-ratelimit-limit"), null);
});

test("publicRoute passes rest-channel request meta and no rate headers", async () => {
  const metaCalls = [];
  const { publicRoute } = loadService("src/lib/apiV1/handler.ts", makeDb(), { mocks: { "@/lib/auth/actor": {
    resolveActor: async () => { throw new Error("must not resolve an actor"); }, actorKey: () => "x",
    requestMeta: (_req, requestId, channel) => (metaCalls.push([requestId, channel]), { ip: null, userAgent: null, requestId, channel }) } } });
  let meta;
  const res = await callRoute(publicRoute(async (ctx) => { meta = ctx.meta; return { data: { id: ctx.params.id } }; }), { params: { id: "x1" } });
  assert.deepEqual([res.status, res.body.data.id, res.headers.get("x-ratelimit-limit")], [200, "x1", null]);
  const rid = res.headers.get("x-request-id");
  assert.deepEqual([metaCalls, meta.requestId, meta.channel], [[[rid, "rest"]], rid, "rest"]);
});

// ---- Fix round 1 ----

const downDb = () => {
  const db = makeDb();
  db.client.rpc = async () => ({ data: null, error: { message: "connection refused" } });
  return db;
};

test("any method other than GET/HEAD counts as a write unless the route says write: false", async () => {
  const { apiRoute } = handlerModule(makeDb());
  const route = apiRoute({}, async () => ({ data: {} }));
  for (let i = 0; i < 30; i++) assert.equal((await callRoute(route, { method: "POST" })).status, 200);
  const res = await callRoute(route, { method: "DELETE" });
  assert.deepEqual([res.status, res.headers.get("x-ratelimit-limit")], [429, "30"]);
  assert.equal((await callRoute(route)).status, 200);
});

test("limiter down: undeclared POST/PATCH/DELETE get 503; GET/HEAD and write: false go through; write: true refuses a GET", async () => {
  const { apiRoute } = handlerModule(downDb());
  let runs = 0;
  const undeclared = apiRoute({}, async () => { runs += 1; return { data: {} }; });
  for (const method of ["POST", "PATCH", "PUT", "DELETE"]) {
    const res = await callRoute(undeclared, { method });
    assert.deepEqual([res.status, res.body.error.code], [503, "rate_limit_unavailable"], method);
  }
  assert.equal(runs, 0);
  assert.equal((await callRoute(undeclared)).status, 200);
  assert.equal((await callRoute(undeclared, { method: "HEAD" })).status, 200);
  assert.equal((await callRoute(apiRoute({ write: false }, async () => ({ data: {} })), { method: "POST" })).status, 200);
  assert.equal((await callRoute(apiRoute({ write: true }, async () => ({ data: {} })))).status, 503);
});

test("GET /api/v1/me and /api/v1/accounts stay reads (limiter down → 200)", async () => {
  for (const [rel, svc] of [["src/app/api/v1/me/route.ts", { getWorkspace: async () => ({ me: 1 }) }], ["src/app/api/v1/accounts/route.ts", { accountList: async () => ({ accounts: [], unavailable_platforms: [] }) }]]) {
    const route = loadService(rel, downDb(), { mocks: { "@/lib/services/accounts": svc, "@/lib/auth/actor": { resolveActor: async () => testActor(), actorKey: (a) => `key:${a.keyId}`,
      requestMeta: () => ({ ip: null, userAgent: null, requestId: "r" }) } } });
    const res = await callRoute(route.GET);
    assert.equal(res.status, 200, rel);
  }
});

test("publicRoute refuses everything with api_access_disabled when no team has API access", async () => {
  let runs = 0;
  const { publicRoute } = loadService("src/lib/apiV1/handler.ts", makeDb(), { env: { ...ENV, API_ACCESS_TEAM_IDS: "" } });
  const res = await callRoute(publicRoute(async () => { runs += 1; return { data: {} }; }), { method: "POST" });
  assert.deepEqual([res.status, res.body.error.code, runs], [403, "api_access_disabled", 0]);
  assert.ok(res.headers.get("x-request-id"));
});
