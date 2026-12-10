// Run: node --test scripts/test-mcp-result.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { z } from "zod";
import { loadTs } from "./harness.mjs";
import { ENV, plain } from "./apiFixtures.mjs";

const load = (rel) => loadTs(rel, { env: ENV });
const { ApiError, API_ERRORS } = load("src/lib/apiV1/errors.ts");
const SAMPLE = {
  reason: "revoked", expires_at: "2026-12-01T00:00:00.000Z", action: "create posts", account_id: "a1", platform: "YouTube",
  first_issue: "upload_id: Invalid UUID", fields: "privacy_level", limit: 280, field: "caption", length: 300, upload_id: "u1",
  status: "posting", size_mb: 2048, limit_gb: 25, used_gb: 24.5, post_id: "p1", group_id: "g1", existing_post_id: "p0",
  existing_status: "scheduled", scope: "account", count: 15, at: "2026-12-10T15:00:00.000Z", cap: 15, bucket_label: "requests",
  window_label: "minute", retry_after: 12, method: "GET", path: "/api/v1/nope", request_id: "req-1", account: "TikTok 25",
};
// Codes no tool can return: REST routing, the website's key management, the approval page, the drop page.
const NOT_FROM_TOOLS = new Set(["not_found", "method_not_allowed", "too_many_keys", "api_key_not_found", "nothing_pending",
  "content_changed", "choices_missing", "drop_link_invalid", "drop_link_expired", "drop_link_used"]);

test("an ApiError becomes a tool error with the REST code and message, plus a hint", () => {
  const err = new ApiError("account_not_allowed", { account_id: "a1" });
  const out = plain(load("src/lib/mcp/errors.ts").toolError(err, "req-1"));
  assert.equal(out.isError, true);
  assert.deepEqual(out.structuredContent, { error: { code: "account_not_allowed", message: err.message,
    details: { account_id: "a1" }, tool_hint: "list_accounts returns the account ids this key can use." } });
  assert.equal(out.content[0].text, `Error account_not_allowed: ${err.message}\nlist_accounts returns the account ids this key can use.`);
});

test("an unexpected error is internal_error with the request id and nothing else", () => {
  const out = plain(load("src/lib/mcp/errors.ts").toolError(new Error("db password=hunter2"), "req-77"));
  assert.equal(out.structuredContent.error.code, "internal_error");
  assert.match(out.structuredContent.error.message, /req-77/);
  assert.equal(out.structuredContent.error.details, undefined);
  assert.doesNotMatch(JSON.stringify(out), /hunter2/);
});

test("no plan, pricing or upgrade wording in any error a tool can return", () => {
  const { toolError } = load("src/lib/mcp/errors.ts");
  for (const code of Object.keys(API_ERRORS)) {
    if (NOT_FROM_TOOLS.has(code)) continue;
    const text = plain(toolError(new ApiError(code, SAMPLE), "req-1")).content[0].text;
    assert.doesNotMatch(text, /\b(plan|plans|upgrade|pricing|premium|subscribe|subscription)\b/i, code);
  }
});

test("every message is Phase 1a's, word for word", () => {
  const { toolError } = load("src/lib/mcp/errors.ts");
  for (const code of Object.keys(API_ERRORS)) {
    if (NOT_FROM_TOOLS.has(code) || code === "internal_error") continue;
    const e = new ApiError(code, SAMPLE);
    assert.equal(plain(toolError(e, "r")).structuredContent.error.message, e.message, code);
  }
});

test("every hint belongs to a code in Phase 1a's catalog that a tool can return", () => {
  const { TOOL_HINTS } = load("src/lib/mcp/errors.ts");
  for (const code of Object.keys(TOOL_HINTS)) {
    assert.ok(code in API_ERRORS, code);
    assert.ok(!NOT_FROM_TOOLS.has(code), code);
  }
  assert.doesNotMatch(TOOL_HINTS.x_duplicate_across_accounts, /existing_post_id|get_post/);
  assert.match(TOOL_HINTS.upload_not_ready, /get_upload/);
  assert.doesNotMatch(TOOL_HINTS.upload_not_ready, /complete_upload|create_upload/); // the video may only be processing
});

test("success: structuredContent plus a text block capped at 2,000 characters", () => {
  const r = load("src/lib/mcp/result.ts");
  assert.deepEqual(plain(r.toolSuccess({ a: 1 }, "Done.")), { content: [{ type: "text", text: "Done." }], structuredContent: { a: 1 } });
  const long = plain(r.toolSuccess({ a: 1 }, "x".repeat(5000))).content[0].text;
  assert.equal(long.length, r.MCP_MAX_TEXT_CHARS);
  assert.ok(long.endsWith("…"));
});

test("fitResult shortens long captions and titles only when the result is over budget", () => {
  const { fitResult, MCP_MAX_RESULT_BYTES } = load("src/lib/mcp/result.ts");
  const small = { posts: [{ caption: "hi", title: "t" }], text_shortened: false };
  assert.deepEqual(plain(fitResult(small)), small);
  const post = () => ({ caption: "c".repeat(9000), title: "t", published_text: { title: null, caption: "p".repeat(9000) } });
  const fitted = plain(fitResult({ posts: Array.from({ length: 20 }, post), text_shortened: false }));
  assert.equal(fitted.text_shortened, true);
  assert.ok(JSON.stringify(fitted).length <= MCP_MAX_RESULT_BYTES);
  assert.equal(fitted.posts[0].caption.length, 1001);
  assert.equal(fitted.posts[0].published_text.caption.length, 1001);
  assert.equal(fitted.posts[0].title, "t");
});

const utf8 = (x) => Buffer.byteLength(JSON.stringify(x), "utf8");
const LONE_SURROGATE = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/;

test("the budget counts UTF-8 bytes: CJK and emoji captions under 64 Ki characters but over 64 KiB are shortened", () => {
  const { fitResult, MCP_MAX_RESULT_BYTES } = load("src/lib/mcp/result.ts");
  for (const unit of ["漢", "😀"]) {
    const data = { posts: Array.from({ length: 20 }, () => ({ caption: unit.repeat(2_000 / unit.length), title: "t" })), text_shortened: false };
    assert.ok(JSON.stringify(data).length <= MCP_MAX_RESULT_BYTES, "fits when counted in UTF-16 units");
    assert.ok(utf8(data) > MCP_MAX_RESULT_BYTES, "does not fit in UTF-8 bytes");
    const fitted = plain(fitResult(data));
    assert.equal(fitted.text_shortened, true, unit);
    assert.ok(utf8(fitted) <= MCP_MAX_RESULT_BYTES, unit);
  }
  // 1,000 characters is not short enough when each is 3 bytes and every post carries two captions:
  // the texts are cut further until the result fits.
  const cjk = plain(fitResult({ posts: Array.from({ length: 20 }, () => ({ caption: "漢".repeat(9_000), published_text: { caption: "漢".repeat(9_000) } })), text_shortened: false }));
  assert.equal(cjk.text_shortened, true);
  assert.ok(utf8(cjk) <= MCP_MAX_RESULT_BYTES);
  assert.ok(cjk.posts[0].caption.length < 1_001 && cjk.posts[0].caption.endsWith("…"));
  const { MCP_MAX_DATA_BYTES } = load("src/lib/mcp/result.ts");
  const ascii = { posts: [{ caption: "c".repeat(MCP_MAX_DATA_BYTES - 100) }], text_shortened: false };
  assert.ok(utf8(ascii) <= MCP_MAX_DATA_BYTES);
  assert.deepEqual(plain(fitResult(ascii)), ascii, "exactly the bytes it has, no more");
});

test("the data budget leaves room for the largest text: structuredContent and text fit 64 KiB together", () => {
  const r = load("src/lib/mcp/result.ts");
  assert.ok(r.MCP_MAX_DATA_BYTES < r.MCP_MAX_RESULT_BYTES);
  // Over the data budget but under 64 KiB on its own: shortened, because the text needs its share.
  const near = { posts: [{ caption: "c".repeat(r.MCP_MAX_RESULT_BYTES - 1_000) }], text_shortened: false };
  assert.ok(utf8(near) <= r.MCP_MAX_RESULT_BYTES && utf8(near) > r.MCP_MAX_DATA_BYTES);
  assert.equal(plain(r.fitResult(near)).text_shortened, true);
  // The largest data with the costliest text (control characters are escaped as \u00XX in JSON).
  const pad = "c".repeat(r.MCP_MAX_DATA_BYTES - utf8({ blob: "" }));
  const data = { blob: pad };
  assert.equal(utf8(data), r.MCP_MAX_DATA_BYTES);
  for (const unit of ["\u0001", "漢", "😀", "\""]) {
    const whole = plain(r.toolSuccess(data, unit.repeat(5_000)));
    assert.ok(utf8(whole) <= r.MCP_MAX_RESULT_BYTES, `${JSON.stringify(unit)}: ${utf8(whole)}`);
  }
});

test("shortening never splits a surrogate pair", () => {
  const r = load("src/lib/mcp/result.ts");
  // "a" first puts the 1,000th code unit on the high half of an emoji.
  const caption = "a" + "😀".repeat(3_000);
  const fitted = plain(r.fitResult({ posts: Array.from({ length: 20 }, () => ({ caption })), text_shortened: false }));
  assert.doesNotMatch(fitted.posts[0].caption, LONE_SURROGATE);
  assert.ok(fitted.posts[0].caption.endsWith("😀…"));
  // Without the "a", the 1,999th code unit (where the text cap cuts) is the high half of an emoji.
  const text = plain(r.toolSuccess({}, "😀".repeat(3_000))).content[0].text;
  assert.doesNotMatch(text, LONE_SURROGATE);
  assert.ok(text.length <= r.MCP_MAX_TEXT_CHARS && text.endsWith("😀…"));
});

test("jsonSchemaOf follows field docs through a nullable object", () => {
  const { jsonSchemaOf } = load("src/lib/mcp/result.ts");
  const s = plain(jsonSchemaOf(z.strictObject({ a: z.strictObject({ b: z.string() }).nullable(), list: z.array(z.strictObject({ c: z.string() }).nullable()) }),
    "input", { "a.b": "Doc b.", "list.c": "Doc c." }));
  const nonNull = (n) => n.anyOf.find((x) => x.type !== "null");
  assert.equal(nonNull(s.properties.a).properties.b.description, "Doc b.");
  assert.equal(nonNull(s.properties.list.items).properties.c.description, "Doc c.");
  assert.throws(() => jsonSchemaOf(z.strictObject({ a: z.strictObject({ b: z.string() }).nullable() }), "input", { "a.x": "?" }), /no property "x"/);
});

test("jsonSchemaOf: draft 2020-12 object schema, no $schema key, field docs by path, unknown paths refused", () => {
  const { jsonSchemaOf } = load("src/lib/mcp/result.ts");
  const s = plain(jsonSchemaOf(z.strictObject({ upload_id: z.uuid(), targets: z.array(z.strictObject({ account_id: z.uuid() })) }), "input",
    { upload_id: "An id from list_uploads.", "targets.account_id": "An id from list_accounts." }));
  assert.equal(s.type, "object");
  assert.equal(s.$schema, undefined);
  assert.equal(s.additionalProperties, false);
  assert.equal(s.properties.upload_id.format, "uuid");
  assert.equal(s.properties.upload_id.description, "An id from list_uploads.");
  assert.equal(s.properties.targets.items.properties.account_id.description, "An id from list_accounts.");
  assert.throws(() => jsonSchemaOf(z.strictObject({ a: z.string() }), "input", { b: "x" }), /no property "b"/);
});
