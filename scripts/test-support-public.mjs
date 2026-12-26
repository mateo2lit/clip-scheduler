// Run: node --test scripts/test-support-public.mjs
// Which pages a signed-out visitor can open: help must be reachable, account pages must not.
import test from "node:test";
import assert from "node:assert/strict";
import { loadModule, nextServer } from "./harness.mjs";
import * as authLinks from "../src/lib/authLinks.ts";

function middlewareFor(path, session = null) {
  const href = `https://clipdash.test${path}`;
  const { exports } = loadModule("src/middleware.ts", {
    "@supabase/ssr": { createServerClient: () => ({ auth: { getSession: async () => ({ data: { session } }) } }) },
    "next/server": nextServer,
    "@/lib/authLinks": authLinks,
    "@/lib/signInFlow": loadModule("src/lib/signInFlow.ts", { "./authLinks": authLinks }).exports,
  });
  return exports.middleware({ nextUrl: new URL(href), url: href, cookies: { getAll: () => [] } });
}

test("a signed-out visitor can open the support page", async () => {
  for (const path of ["/support", "/support?tab=articles", "/support?tab=tickets"]) {
    const res = await middlewareFor(path);
    assert.equal(res.redirectedTo, undefined, path);
    assert.equal(res.passedThrough, true, path);
  }
});

test("every account page still asks a signed-out visitor to sign in", async () => {
  const paths = [
    "/dashboard", "/uploads", "/upload", "/scheduled", "/posted", "/drafts", "/calendar", "/comments",
    "/settings", "/analytics", "/welcome", "/onboarding", "/invites", "/settings/anything",
  ];
  for (const path of paths) {
    const res = await middlewareFor(path);
    const to = new URL(res.redirectedTo);
    assert.equal(to.pathname, "/login", path);
    assert.equal(to.searchParams.get("redirect"), path);
  }
});
