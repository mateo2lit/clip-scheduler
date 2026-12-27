// Run: node --test scripts/test-api-v1-envelope.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { z } from "zod";
import { loadTs, nextServer } from "./harness.mjs";
import { ENV, COMMERCIAL_WORDS } from "./apiFixtures.mjs";

const load = (rel) => loadTs(rel, { env: ENV, mocks: { "next/server": nextServer } });
const SAMPLE = {
  reason: "invalid", expires_at: "2026-12-01T00:00:00.000Z", action: "create posts", account_id: "a1", platform: "YouTube",
  first_issue: "upload_id: Invalid UUID", fields: "privacy_level", limit: 280, field: "caption", length: 300,
  upload_id: "u1", status: "posting", size_mb: 2048, limit_gb: 25, used_gb: 24.5, reason_text: "x", post_id: "p1",
  group_id: "g1", existing_post_id: "p0", existing_status: "scheduled", scope: "account", count: 15, at: "2026-12-10T15:00:00.000Z",
  cap: 15, bucket_label: "requests", window_label: "minute", retry_after: 12, method: "GET", path: "/api/v1/nope",
  request_id: "req-1", account: "TikTok 25", plan: "creator", max_mb: 1024, hours: 2, pending_days: 7, allowed: "GET",
};

test("every error code has an HTTP status and a complete message", () => {
  const { API_ERRORS, ApiError } = load("src/lib/apiV1/errors.ts");
  for (const code of Object.keys(API_ERRORS)) {
    const err = new ApiError(code, { ...SAMPLE, reason: SAMPLE.reason });
    assert.ok(err.status >= 400 && err.status < 600, code);
    assert.ok(err.message.length > 20, code);
    assert.doesNotMatch(err.message, /\{|\}|undefined|null/, code);
  }
});

test("unauthorized explains each reason differently", () => {
  const { ApiError } = load("src/lib/apiV1/errors.ts");
  const msgs = ["missing", "invalid", "web_session", "revoked", "expired"].map((reason) => new ApiError("unauthorized", { reason, expires_at: SAMPLE.expires_at }).message);
  assert.equal(new Set(msgs).size, 5);
  assert.match(msgs[0], /Authorization: Bearer cd_live_/);
  assert.match(msgs[4], /expired on 2026-12-01/);
});

test("the spec's status codes", () => {
  const { ApiError } = load("src/lib/apiV1/errors.ts");
  const want = { unauthorized: 401, forbidden_mode: 403, account_not_allowed: 403, platform_disabled: 403, cap_reached: 409,
    rate_limited: 429, duplicate_post: 409, x_duplicate_across_accounts: 409, tiktok_choices_made_at_approval: 400,
    content_changed: 409, idempotency_conflict: 409, validation_failed: 400, post_not_found: 404, not_found: 404 };
  for (const [code, status] of Object.entries(want)) assert.equal(new ApiError(code, SAMPLE).status, status, code);
});

test("ok() and fail() build the envelope with X-Request-Id", async () => {
  const { ok, fail } = load("src/lib/apiV1/envelope.ts");
  const { ApiError } = load("src/lib/apiV1/errors.ts");
  const good = ok({ a: 1 }, { status: 201, requestId: "req-9" });
  assert.equal(good.status, 201);
  assert.equal(good.headers.get("x-request-id"), "req-9");
  assert.deepEqual(await good.json(), { ok: true, data: { a: 1 } });
  const bad = fail(new ApiError("post_not_found", { post_id: "p1" }), { requestId: "req-9" });
  const body = await bad.json();
  assert.equal(bad.status, 404);
  assert.equal(body.ok, false);
  assert.equal(body.error.code, "post_not_found");
  assert.match(body.error.message, /Post p1 was not found/);
  assert.deepEqual(Object.keys((await fail(new ApiError("post_not_found", { post_id: "p1" }), { requestId: "r" }).json()).error), ["code", "message", "details"]);
});

test("fail() never sends details for internal_error", async () => {
  const { fail } = load("src/lib/apiV1/envelope.ts");
  const { ApiError } = load("src/lib/apiV1/errors.ts");
  const res = fail(new ApiError("internal_error", { request_id: "req-7", stack: "secret stack" }), { requestId: "req-7" });
  const body = await res.json();
  assert.equal(res.status, 500);
  assert.deepEqual(Object.keys(body.error), ["code", "message"]);
  assert.match(body.error.message, /request req-7/);
});

test("parseJson refuses a body longer than 1,000,000 characters as validation_failed", async () => {
  const { parseJson } = load("src/lib/apiV1/parse.ts");
  const schema = z.object({ s: z.string() });
  const sized = (n) => JSON.stringify({ s: "x".repeat(n - JSON.stringify({ s: "" }).length) });
  assert.equal(sized(1_000_000).length, 1_000_000);
  assert.equal((await parseJson(new Request("https://x.test", { method: "POST", body: sized(1_000_000) }), schema)).s.length, 1_000_000 - 8);
  await assert.rejects(parseJson(new Request("https://x.test", { method: "POST", body: sized(1_000_001) }), schema),
    (e) => e.code === "validation_failed" && e.details.issues[0].path === "body"
      && e.message === "The request is invalid: body: must be at most 1,000,000 characters. error.details.issues lists every problem.");
});

test("parseJson: bad JSON and schema problems become validation_failed with paths", async () => {
  const { parseJson } = load("src/lib/apiV1/parse.ts");
  const schema = z.strictObject({ targets: z.array(z.strictObject({ account_id: z.uuid() })) });
  await assert.rejects(parseJson(new Request("https://x.test", { method: "POST", body: "{nope" }), schema),
    (e) => e.code === "validation_failed" && /valid JSON/.test(e.message));
  await assert.rejects(parseJson(new Request("https://x.test", { method: "POST", body: JSON.stringify({ targets: [{ account_id: "x" }] }) }), schema),
    (e) => e.code === "validation_failed" && e.details.issues[0].path === "targets.0.account_id" && /^The request is invalid: targets\.0\.account_id: /.test(e.message));
});

test("parseValue validates a plain value (used by MCP tool arguments) with the same error shape", () => {
  const { parseValue } = load("src/lib/apiV1/parse.ts");
  const schema = z.strictObject({ upload_id: z.uuid(), limit: z.number().int().max(100) });
  assert.deepEqual(JSON.parse(JSON.stringify(parseValue(schema, { upload_id: "00000000-0000-4000-8000-000000000041", limit: 5 }))),
    { upload_id: "00000000-0000-4000-8000-000000000041", limit: 5 });
  assert.throws(() => parseValue(schema, { upload_id: "nope", limit: 500 }),
    (e) => e.code === "validation_failed" && e.status === 400 && e.details.issues.map((i) => i.path).join(",") === "upload_id,limit");
  assert.throws(() => parseValue(schema, null), (e) => e.code === "validation_failed" && e.details.issues[0].path === "body");
});

test("isApiError recognises ApiErrors from any module copy, and nothing else", () => {
  const a = load("src/lib/apiV1/errors.ts");
  const b = load("src/lib/apiV1/errors.ts"); // a second sandbox, like a route vs a test
  assert.equal(a.isApiError(new b.ApiError("post_not_found", { post_id: "p" })), true);
  assert.equal(a.isApiError(new Error("x")), false);
  assert.equal(a.isApiError({ name: "ApiError", code: "made_up" }), false);
  assert.equal(a.isApiError(null), false);
});

test("the wording check catches the inflections too", () => {
  for (const w of ["plan", "plans", "price", "pricing", "priced", "upgrade", "upgraded", "upgrades", "subscribe", "subscriptions", "subscribed",
    "billing", "billed", "bill", "renew", "renewal", "renewed", "trial", "trials"]) assert.match(`Your ${w} here`, COMMERCIAL_WORDS, w);
  for (const ok of ["platform", "planned", "explain", "subscribers", "notify_subscribers"]) assert.doesNotMatch(ok, COMMERCIAL_WORDS, ok);
});

test("no code or message an API caller can see mentions plans, pricing, upgrades, subscriptions or billing", () => {
  const { API_ERRORS, ApiError } = load("src/lib/apiV1/errors.ts");
  for (const code of Object.keys(API_ERRORS)) {
    // Code names use underscores (word characters), so match substrings rather than whole words.
    assert.doesNotMatch(code, /plan|pric|upgrade|subscri|billing|renew|trial/i, `code name ${code}`);
    for (const reason of ["missing", "invalid", "web_session", "revoked", "expired"]) {
      const m = new ApiError(code, { ...SAMPLE, reason }).message;
      assert.doesNotMatch(m, COMMERCIAL_WORDS, `${code}: ${m}`);
    }
  }
  assert.equal(new ApiError("access_paused").status, 403);
  assert.equal(new ApiError("access_paused").message,
    "API access for this workspace is paused. The workspace owner can restore it on the Clip Dash website; this key works again as soon as access is restored.");
});

test("urls come from NEXT_PUBLIC_SITE_URL", () => {
  const u = load("src/lib/apiV1/urls.ts");
  assert.equal(u.approvalUrl("g1"), "https://clipdash.test/approve/g1");
  assert.equal(u.dropUrl("tok"), "https://clipdash.test/drop#tok");
});
