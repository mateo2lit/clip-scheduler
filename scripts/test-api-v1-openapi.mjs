// Run: node --test scripts/test-api-v1-openapi.mjs
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { loadTs, root, nextServer } from "./harness.mjs";
import { plain } from "./apiFixtures.mjs";

const o = () => loadTs("src/lib/apiV1/openapi.ts", { mocks: { "next/server": nextServer } });
const doc = () => plain(o().buildOpenApi());
const yamlPath = path.join(root, "openapi/openapi.yaml");
// Git may check the file out with CRLF line endings on Windows; the content is what matters.
const readYaml = () => fs.readFileSync(yamlPath, "utf8").replace(/\r\n/g, "\n");

test("toYaml emits JSON-quoted YAML", () => {
  assert.equal(o().toYaml({ a: [1, "x: y"], b: { c: null }, d: [] }).trimStart(), '"a":\n  - 1\n  - "x: y"\n"b":\n  "c": null\n"d": []');
});

test("toYaml keeps the file ASCII: other characters are escaped", () => {
  assert.equal(o().toYaml({ k: "cd_live_… ‍ \u{1F600}" }).trimStart(), '"k": "cd_live_\\u2026 \\u200d \\U0001f600"');
});

test("toYaml leaves out a key whose value is undefined, as JSON does", () => {
  assert.equal(o().toYaml({ a: 1, b: undefined, c: { d: undefined } }).trimStart(), '"a": 1\n"c": {}');
});

/** Every `export const METHOD = apiRoute` in src/app/api/v1/**\/route.ts as "method /path", skipping the catch-all (and the 405 answers). */
function v1Routes(dir = path.join(root, "src/app/api/v1"), parts = []) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    if (e.isDirectory()) return /^\[\[?\.\.\./.test(e.name) ? [] : v1Routes(path.join(dir, e.name), [...parts, e.name.replace(/^\[(.+)\]$/, "{$1}")]);
    if (e.name !== "route.ts") return [];
    const src = fs.readFileSync(path.join(dir, e.name), "utf8");
    return [...src.matchAll(/export const (GET|POST|PATCH|PUT|DELETE) = apiRoute\b/g)].map((m) => `${m[1].toLowerCase()} /${parts.join("/")}`);
  });
}

test("every v1 route is documented, and nothing else", () => {
  const documented = plain(o().ROUTES.map((r) => `${r.method} ${r.path}`).sort());
  assert.deepEqual(documented, v1Routes().sort());
  const paths = Object.keys(doc().paths);
  for (const p of paths) assert.doesNotMatch(p, /api-keys|approvals|drop/, "website-only routes are not documented");
});

test("documented error codes exist and the document builds", () => {
  const { API_ERRORS } = loadTs("src/lib/apiV1/errors.ts");
  for (const r of o().ROUTES) for (const c of r.errors) assert.ok(c in API_ERRORS, `${r.path}: ${c}`);
  const d = doc();
  assert.equal(d.openapi, "3.1.0");
  assert.ok(d.paths["/posts"].post.parameters.some((p) => p.name === "Idempotency-Key" && p.in === "header"));
  const withIdempotency = Object.entries(d.paths).flatMap(([p, ops]) => Object.entries(ops)
    .filter(([, op]) => (op.parameters ?? []).some((x) => x.name === "Idempotency-Key")).map(([m]) => `${m} ${p}`));
  assert.deepEqual(withIdempotency, ["post /posts"]);
});

test("each route's error responses are keyed by the codes' own HTTP statuses", () => {
  const { API_ERRORS } = loadTs("src/lib/apiV1/errors.ts");
  const d = doc();
  for (const r of o().ROUTES) {
    const op = d.paths[r.path][r.method];
    const listed = Object.entries(op.responses).filter(([s]) => Number(s) >= 400)
      .flatMap(([status, res]) => res.content["application/json"].schema.allOf[1].properties.error.properties.code.enum.map((c) => [c, Number(status)]));
    assert.deepEqual(listed.map(([c]) => c).sort(), [...new Set(r.errors)].sort(), `${r.method} ${r.path}`);
    for (const [c, status] of listed) assert.equal(status, API_ERRORS[c].status, `${r.method} ${r.path} ${c}`);
    for (const c of ["unauthorized", "rate_limited", "internal_error"]) assert.ok(r.errors.includes(c), `${r.method} ${r.path} lacks ${c}`);
  }
});

test("the error envelope lists every error code with its HTTP status", () => {
  const { API_ERRORS } = loadTs("src/lib/apiV1/errors.ts");
  const code = doc().components.schemas.ErrorCode;
  assert.deepEqual([...code.enum].sort(), Object.keys(API_ERRORS).sort());
  assert.deepEqual(code["x-http-status"], Object.fromEntries(Object.entries(API_ERRORS).map(([c, def]) => [c, def.status])));
  for (const c of Object.keys(API_ERRORS)) assert.match(code.description, new RegExp(`\\b${c} \\(${API_ERRORS[c].status}\\)`));
});

test("server, key scheme, envelope and response headers", () => {
  const d = doc();
  assert.deepEqual(d.servers, [{ url: "https://clipdash.org/api/v1" }]);
  assert.deepEqual(d.security, [{ ApiKey: [] }]);
  assert.equal(d.components.securitySchemes.ApiKey.type, "http");
  assert.equal(d.components.securitySchemes.ApiKey.scheme, "bearer");
  assert.match(d.components.securitySchemes.ApiKey.bearerFormat, /^cd_live_/);
  const me = d.paths["/me"].get.responses["200"];
  assert.deepEqual(Object.keys(me.headers).sort(), ["X-RateLimit-Limit", "X-RateLimit-Remaining", "X-RateLimit-Reset", "X-Request-Id"]);
  assert.deepEqual(me.content["application/json"].schema.properties.ok, { const: true });
  assert.deepEqual(me.content["application/json"].schema.properties.data, { $ref: "#/components/schemas/Workspace" });
  const limited = d.paths["/me"].get.responses["429"];
  assert.ok(limited.headers["Retry-After"] && limited.headers["X-Request-Id"]);
  assert.ok(d.paths["/posts"].post.responses["503"].headers["Retry-After"]);
  assert.ok(d.paths["/posts"].post.responses["201"].headers["Idempotent-Replayed"]);
  for (const [p, ops] of Object.entries(d.paths)) {
    for (const [m, op] of Object.entries(ops)) {
      // 401 and 403 include the key checks, which refuse before any rate check.
      for (const status of ["401", "403"]) {
        if (op.responses[status]) assert.ok(!op.responses[status].headers["X-RateLimit-Limit"], `${m} ${p} ${status} lists rate headers`);
      }
    }
  }
});

test("the response fields added since the plan are described", () => {
  const s = doc().components.schemas;
  assert.ok(s.PublishedText.properties.truncated && s.PublishedText.properties.will_fail);
  assert.ok(s.PostValidation.properties.key_posts_remaining_today && s.PostValidation.properties.approval_required);
  for (const old of ["posts_remaining_today", "will_need_approval"]) assert.ok(!(old in s.PostValidation.properties), old);
  const target = s.PostValidation.properties.targets.items.properties;
  assert.ok(target.needs_choices && !target.needs_approval_choices);
  assert.ok(s.ApiAccount.properties.posts_remaining_today, "the account's own allowance keeps its name");
  assert.ok(s.PostView.properties.warnings && s.PostView.properties.approval_required);
  assert.ok(s.PostGroupView.properties.approval_required);
  for (const f of ["truncated", "will_fail"]) assert.ok(s.PublishedText.properties[f].description, f);
  assert.ok(s.PostView.properties.approval_required.description && s.PostGroupView.properties.approval_required.description);
  assert.ok(!("preview" in s.UploadView.properties) && !("preview" in s.UploadTicketCreated.properties));
  assert.equal(s.PostView.additionalProperties, undefined, "callers must tolerate new response fields");
  assert.equal(s.CreatePostBody.additionalProperties, false, "request bodies refuse unknown fields");
});

test("target settings are documented per platform", () => {
  const s = doc().components.schemas;
  const refs = s.PostTarget.properties.settings.anyOf.map((x) => x.$ref);
  assert.deepEqual(refs, ["YouTube", "TikTok", "Instagram", "Facebook", "LinkedIn", "Bluesky", "X", "Pinterest"].map((p) => `#/components/schemas/${p}Settings`));
  assert.deepEqual(Object.keys(s.TikTokSettings.properties), ["cover_timestamp_ms"]);
  assert.ok(s.PinterestSettings.properties.board_id);
  for (const k of ["localizations", "default_language"]) assert.ok(!(k in s.YouTubeSettings.properties), `${k} is not offered yet`);
});

test("descriptions say posts wait for approval and that TikTok's choices are made by a person", () => {
  const info = doc().info.description;
  assert.match(info, /wait for the account owner's approval in Clip Dash unless the response says otherwise/);
  assert.match(info, /TikTok's privacy, comment, duet, stitch and branded-content choices are made by a person on the approval page/);
  assert.match(doc().paths["/posts"].post.description, /approval/);
});

test("retention and time limits are stated where a caller needs them", () => {
  const d = doc();
  const retention = "A video uploaded through the API that has no posts is deleted 7 days after it was completed.";
  for (const [p, m] of [["/uploads", "post"], ["/uploads", "get"], ["/uploads/{id}", "get"], ["/posts/{id}", "delete"]]) {
    assert.ok(d.paths[p][m].description.includes(retention), `${m} ${p}`);
  }
  assert.doesNotMatch(readYaml(), /upload is kept/i);
  assert.match(d.paths["/uploads"].post.description, /used within 2 hours/);
  assert.match(d.paths["/uploads"].post.description, /completed within 24 hours/);
  assert.match(d.paths["/posts"].post.description, /A post waiting for approval expires after 7 days/);
});

test("no pattern uses Unicode property escapes; the file-name rule is described in words", () => {
  const yaml = readYaml();
  assert.doesNotMatch(yaml, /\\p\{/);
  const filename = doc().components.schemas.CreateUploadBody.properties.filename;
  assert.equal(filename.pattern, undefined);
  assert.match(filename.description, /control or formatting characters/);
});

test("no caller-visible text mentions plans, pricing, upgrades, subscriptions or billing", () => {
  assert.doesNotMatch(readYaml(), /\b(plan|plans|pricing|price|upgrade|subscribe|subscription|billing|renew|trial)\b/i);
});

test("openapi/openapi.yaml is up to date (run: node scripts/generate-openapi.mjs)", () => {
  const { buildOpenApi, toYaml } = o();
  const want = `# Generated by scripts/generate-openapi.mjs from src/lib/apiV1. Do not edit by hand.\n${toYaml(buildOpenApi()).trimStart()}\n`;
  assert.equal(readYaml(), want);
  assert.doesNotMatch(want, /[^\x00-\x7f]/, "the file is ASCII");
});

// ── Final fix wave: the public contract ──

test("the post group path parameter is group_id, as the route folder", () => {
  const d = doc();
  assert.ok(d.paths["/post-groups/{group_id}"]?.get);
  assert.ok(!d.paths["/post-groups/{groupId}"]);
  assert.deepEqual(d.paths["/post-groups/{group_id}"].get.parameters.map((p) => p.name), ["group_id"]);
  assert.doesNotMatch(readYaml(), /groupId/);
});

test("cap_reached is a 409 (waiting a fixed time does not help); approval_forbidden is gone", () => {
  const { API_ERRORS } = loadTs("src/lib/apiV1/errors.ts");
  assert.equal(API_ERRORS.cap_reached.status, 409);
  assert.ok(!("approval_forbidden" in API_ERRORS));
  const create = doc().paths["/posts"].post.responses;
  assert.ok(create["409"].content["application/json"].schema.allOf[1].properties.error.properties.code.enum.includes("cap_reached"));
  assert.deepEqual(create["429"].content["application/json"].schema.allOf[1].properties.error.properties.code.enum, ["rate_limited"]);
});

test("validate: valid means the content would be accepted, also for a read-only key; the body-size limit is stated", () => {
  const d = doc();
  assert.match(d.components.schemas.PostValidation.properties.valid.description, /read-only key/);
  assert.match(d.paths["/posts/validate"].post.description, /read-only key, valid: true means the content would be accepted/);
  assert.match(d.info.description, /1,000,000 characters/);
});

test("unsupported methods answer 405 method_not_allowed in the envelope", () => {
  const { API_ERRORS } = loadTs("src/lib/apiV1/errors.ts");
  assert.equal(API_ERRORS.method_not_allowed.status, 405);
});
