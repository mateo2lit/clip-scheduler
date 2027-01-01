// Run: node --test scripts/test-public-claims.mjs
// Public copy must match what the product does.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { loadTs, root } from "./harness.mjs";

const read = (p) => fs.readFileSync(path.join(root, p), "utf8");
const homeText = (locale) => read(`src/lib/i18n/messages/${locale}/home.ts`);
const homePage = read("src/components/public/HomePage.tsx");
const privacy = read("src/app/privacy/page.tsx");
const GB = 1024 ** 3;
const { STORAGE_LIMIT_BYTES } = loadTs("src/lib/storageLimits.ts");

test("the homepage says a card is needed for the trial and starts on monthly prices", () => {
  for (const text of [homePage, homeText("en"), read("src/lib/i18n/messages/en/common.ts")]) assert.doesNotMatch(text, /no credit card|no payment needed/i);
  assert.match(homeText("en"), /card is required to start the trial/i);
  assert.match(homeText("es"), /se pide una tarjeta al activar la prueba/i);
  assert.match(homePage, /useState<"monthly" \| "annual">\("monthly"\)/);
  // If checkout ever stops asking for a card, this copy has to change with it.
  assert.doesNotMatch(read("src/app/api/stripe/checkout/route.ts"), /payment_method_collection/);
});

test("storage numbers on the homepage are the ones enforced", () => {
  const [creator, team] = [STORAGE_LIMIT_BYTES.creator / GB, STORAGE_LIMIT_BYTES.team / GB];
  assert.ok(homeText("en").includes(`${creator} GB of active storage on Creator and ${team} GB on Team`));
  assert.ok(homeText("es").includes(`${creator} GB de almacenamiento activo en Creator y ${team} GB en Team`));
  // The free workspace's amount is in every language, in both answers about storage.
  const free = STORAGE_LIMIT_BYTES.free / GB;
  for (const locale of ["en", "es", "pt", "fr", "de"]) for (const file of ["home", "support"]) {
    const answer = read(`src/lib/i18n/messages/${locale}/${file}.ts`).split("\n").find((line) => /25.(GB|Go).*50.(GB|Go).*\b5.(GB|Go)/.test(line));
    assert.match(answer ?? "", new RegExp(`\\D${free}[ \u00a0](GB|Go)\\.`), `${locale} ${file}`);
  }
  assert.ok(read("src/app/llms.txt/route.ts").includes(`${creator} GB of active video storage on Creator, ${team} GB on Team. Workspaces on the 3 free posts get ${free} GB.`));
});

test("only Sign In opens the plain login page from the homepage", () => {
  assert.equal(homePage.match(/href=\{to\("\/login"\)\}/g).length, 1);
  assert.ok(homePage.match(/href=\{to\("\/login\?mode=signup"\)\}/g).length >= 6);
});

test("the privacy policy names every service the code sends data to", () => {
  for (const name of ["Anthropic", "GitHub", "Google Analytics", "X Corp.", "Dropbox", "Google Drive", "Resend", "Stripe", "Supabase", "Vercel"]) {
    assert.ok(privacy.includes(name), name);
  }
  assert.ok(privacy.includes("https://www.youtube.com/t/terms"));
  assert.doesNotMatch(privacy, /not forwarded to any other party/);
});

test("homepage screenshots exist and are small", () => {
  const images = [...homePage.matchAll(/src="\/(product-[^"?]+)"/g)].map((m) => m[1]);
  assert.equal(images.length, 2);
  for (const name of images) assert.ok(fs.statSync(path.join(root, "public", name)).size < 150_000, name);
});
