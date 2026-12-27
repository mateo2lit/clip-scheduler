// Run: node --test scripts/test-connect-messages.mjs
// A connect that fails must say why, and bring people back to the page they started from.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { root } from "./harness.mjs";
import { connectErrorMessage, onboardingReturnPath } from "../src/lib/connectMessages.ts";

test("every error code a connect callback can send has a message", () => {
  const dir = path.join(root, "src/app/api/auth");
  const codes = new Set();
  for (const f of fs.readdirSync(dir, { recursive: true }).filter((f) => /callback[\\/]route\.ts$/.test(f))) {
    for (const m of fs.readFileSync(path.join(dir, f), "utf8").matchAll(/redirectError\(req, "([a-z_]+)"\)/g)) codes.add(m[1]);
  }
  assert.ok(codes.size > 3, "found the codes");
  for (const code of codes) assert.ok(connectErrorMessage(code), code);
});

test("only known codes are shown, never text from the address", () => {
  for (const bad of ["<b>x</b>", "constructor", "", null, undefined]) assert.equal(connectErrorMessage(bad), null);
});

test("connection errors explain the next step without repeating the failure", () => {
  assert.equal(connectErrorMessage("token_exchange", "YouTube"), "YouTube returned an error. Try connecting again.");
  assert.match(connectErrorMessage("token_exchange"), /The platform returned an error.*again/);
  assert.match(connectErrorMessage("no_refresh_token"), /ClipDash.*Google Account.*reconnect/);
  assert.doesNotMatch(connectErrorMessage("no_refresh_token"), /Clip Scheduler|refresh token/);
});

test("a failed connect started in onboarding goes back to onboarding", () => {
  assert.equal(onboardingReturnPath("auth_denied", "a=b; clip-onboarding=1; c=d"), "/onboarding?error=auth_denied");
  assert.equal(onboardingReturnPath("auth_denied", "a=b"), null, "started in Settings");
  assert.equal(onboardingReturnPath(null, "clip-onboarding=1"), null, "nothing failed");
  assert.equal(onboardingReturnPath("https://other.example", "clip-onboarding=1"), null, "not one of our codes");
});
