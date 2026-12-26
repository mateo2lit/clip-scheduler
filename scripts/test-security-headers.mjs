// Run: node --test scripts/test-security-headers.mjs
// Next.js reads only the first config file it finds, so there must be exactly one, it must be valid
// for the installed version, and it must send the security headers.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const root = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1")), "..");
const config = require("../next.config.js");

test("there is one Next.js config file", () => {
  assert.deepEqual(fs.readdirSync(root).filter((f) => f.startsWith("next.config.")), ["next.config.js"]);
});

test("the installed Next.js accepts every option", () => {
  const { configSchema } = require("next/dist/server/config-schema.js");
  const result = configSchema.safeParse(config);
  assert.ok(result.success, JSON.stringify(result.error?.issues));
  assert.equal(config.poweredByHeader, false);
  assert.equal(config.pageExtensions, undefined, "which files are pages has not changed");
});

test("the headers cover every path, the home page and API routes included", async () => {
  const loadCustomRoutes = require("next/dist/lib/load-custom-routes.js").default;
  const { buildCustomRoute } = require("next/dist/lib/build-custom-route.js");
  const { headers } = await loadCustomRoutes({ ...config, basePath: "", i18n: undefined, trailingSlash: false });
  // The pattern `next build` writes for the server and for Vercel.
  const pattern = new RegExp(buildCustomRoute("header", headers[0]).regex);
  for (const p of ["/", "/login", "/blog/a-post", "/api/uploads/create", "/_next/static/chunks/x.js"]) assert.ok(pattern.test(p), p);

  const sent = Object.fromEntries(headers[0].headers.map((h) => [h.key.toLowerCase(), h.value]));
  assert.equal(sent["x-frame-options"], "DENY");
  assert.equal(sent["x-content-type-options"], "nosniff");
  assert.equal(sent["referrer-policy"], "strict-origin-when-cross-origin");
  assert.match(sent["permissions-policy"], /camera=\(\), microphone=\(\), geolocation=\(\)/);
  assert.doesNotMatch(sent["strict-transport-security"], /preload|includeSubDomains/i);

  // Later entries win, and they replace what a route sets itself. Only the support ticket page has one.
  assert.deepEqual(headers.slice(1).map((h) => [h.source, h.headers]), [
    ["/api/support/tickets/:id/resolve", [{ key: "Referrer-Policy", value: "no-referrer" }]],
  ]);
});
