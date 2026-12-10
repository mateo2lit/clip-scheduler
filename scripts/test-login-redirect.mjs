// Run: node --test scripts/test-login-redirect.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { loadModule, nextServer } from "./harness.mjs";
import * as authLinks from "../src/lib/authLinks.ts";

function middlewareFor(href, session = null) {
  const { exports } = loadModule("src/middleware.ts", {
    "@supabase/ssr": { createServerClient: () => ({ auth: { getSession: async () => ({ data: { session } }) } }) },
    "next/server": nextServer,
    "@/lib/authLinks": authLinks,
  });
  return exports.middleware({ nextUrl: new URL(href), url: href, cookies: { getAll: () => [] } });
}

test("a signed-out visit keeps the path and the query in redirect", async () => {
  const res = await middlewareFor("https://clipdash.test/uploads?draft=g1&tab=2");
  const to = new URL(res.redirectedTo);
  assert.equal(to.pathname, "/login");
  assert.equal(to.searchParams.get("redirect"), "/uploads?draft=g1&tab=2");
  const plain = new URL((await middlewareFor("https://clipdash.test/settings")).redirectedTo);
  assert.equal(plain.searchParams.get("redirect"), "/settings");
});

test("/drop stays public", async () => {
  const res = await middlewareFor("https://clipdash.test/drop");
  assert.equal(res.redirectedTo, undefined);
  assert.equal(res.passedThrough, true);
});

test("safeRedirectPath allows same-site paths only", () => {
  const { safeRedirectPath } = authLinks;
  assert.equal(safeRedirectPath("/uploads?draft=g1"), "/uploads?draft=g1");
  assert.equal(safeRedirectPath("/dashboard"), "/dashboard");
  for (const bad of ["//evil.example", "/\\evil.example", "/\t/evil.example", "/x\n", "https://evil.example", "evil", "", null, undefined]) {
    assert.equal(safeRedirectPath(bad), null, JSON.stringify(bad));
  }
});
