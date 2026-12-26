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
    "@/lib/signInFlow": loadModule("src/lib/signInFlow.ts", { "./authLinks": authLinks }).exports,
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

test("the invites page needs a sign-in, and comes back to it", async () => {
  const to = new URL((await middlewareFor("https://clipdash.test/invites")).redirectedTo);
  assert.equal(to.pathname, "/login");
  assert.equal(to.searchParams.get("redirect"), "/invites");
});

test("someone already signed in goes from /login to the page the link asked for", async () => {
  const cases = {
    "": "/dashboard",
    "?redirect=%2Fuploads%3Fdraft%3Dg1": "/uploads?draft=g1",
    "?next=/settings": "/settings",
    "?redirect=/invites&next=/settings": "/invites",
    "?invite=1": "/invites",
    "?invite=1&redirect=/calendar": "/calendar",
    "?redirect=https://other.example/x": "/dashboard",
    "?redirect=//other.example/x": "/dashboard",
    "?redirect=/%5Cother.example": "/dashboard",
    "?redirect=/%09/other.example": "/dashboard",
  };
  for (const [query, path] of Object.entries(cases)) {
    const res = await middlewareFor(`https://clipdash.test/login${query}`, { user: {} });
    assert.equal(res.redirectedTo, `https://clipdash.test${path}`, query);
  }
  assert.equal((await middlewareFor("https://clipdash.test/login?redirect=/uploads")).passedThrough, true, "signed out: the form is shown");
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
