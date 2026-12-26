// Run: node --test scripts/test-public-claims.mjs
// Public copy must match what the product does.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { root } from "./harness.mjs";
import { STORAGE_LIMIT_BYTES } from "../src/lib/storageLimits.ts";

const read = (p) => fs.readFileSync(path.join(root, p), "utf8");
const home = read("src/app/page.tsx");
const privacy = read("src/app/privacy/page.tsx");
const GB = 1024 ** 3;

test("the homepage says a card is needed for the trial and starts on monthly prices", () => {
  assert.doesNotMatch(home, /no credit card|no payment needed/i);
  assert.match(home, /card is required to start the trial/i);
  assert.match(home, /useState<"monthly" \| "annual">\("monthly"\)/);
  // If checkout ever stops asking for a card, this copy has to change with it.
  assert.doesNotMatch(read("src/app/api/stripe/checkout/route.ts"), /payment_method_collection/);
});

test("storage numbers on the homepage are the ones enforced", () => {
  assert.ok(home.includes(`${STORAGE_LIMIT_BYTES.creator / GB} GB of active storage on Creator and ${STORAGE_LIMIT_BYTES.team / GB} GB on Team`));
});

test("only Sign In opens the plain login page from the homepage", () => {
  assert.equal(home.match(/href="\/login"/g).length, 1);
  assert.ok(home.match(/href="\/login\?mode=signup"/g).length >= 6);
});

test("the privacy policy names every service the code sends data to", () => {
  for (const name of ["Anthropic", "GitHub", "Google Analytics", "X Corp.", "Dropbox", "Google Drive", "Resend", "Stripe", "Supabase", "Vercel"]) {
    assert.ok(privacy.includes(name), name);
  }
  assert.ok(privacy.includes("https://www.youtube.com/t/terms"));
  assert.doesNotMatch(privacy, /not forwarded to any other party/);
});

test("homepage screenshots exist and are small", () => {
  const images = [...home.matchAll(/src="\/(product-[^"?]+)"/g)].map((m) => m[1]);
  assert.equal(images.length, 2);
  for (const name of images) assert.ok(fs.statSync(path.join(root, "public", name)).size < 150_000, name);
});
