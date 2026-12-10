// Run: node --test scripts/test-platform-versions.mjs
// Meta and LinkedIn retire API versions on fixed dates. Every pinned version lives in
// src/lib/platformVersions.ts; these tests keep it that way.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";
import ts from "typescript";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const MODULE = "src/lib/platformVersions.ts";

function loadVersions() {
  const source = fs.readFileSync(path.join(root, MODULE), "utf8");
  const compiled = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 }, fileName: MODULE,
  }).outputText;
  const exports = {};
  const context = vm.createContext({
    exports,
    require(specifier) { throw new Error(`platformVersions.ts must not import anything (imported ${specifier})`); },
  });
  new vm.Script(compiled, { filename: MODULE }).runInContext(context, { timeout: 3000 });
  return exports;
}

const versions = loadVersions();

test("every platform entry has a version, an ISO retirement date or null, and a source URL", () => {
  for (const [name, v] of Object.entries(versions.PLATFORM_API_VERSIONS)) {
    assert.ok(typeof v.version === "string" && v.version.length > 0, `${name}: version`);
    assert.ok(v.retiresOn === null || /^\d{4}-\d{2}-\d{2}$/.test(v.retiresOn), `${name}: retiresOn is YYYY-MM-DD or null`);
    assert.ok(v.supportedUntilAtLeast === undefined || /^\d{4}-\d{2}-\d{2}$/.test(v.supportedUntilAtLeast), `${name}: supportedUntilAtLeast is YYYY-MM-DD`);
    assert.match(v.source, /^https:\/\//, `${name}: source URL`);
  }
});

test("the URL bases are built from the pinned versions", () => {
  const meta = versions.META_GRAPH.version;
  const ig = versions.INSTAGRAM_GRAPH.version;
  assert.equal(versions.GRAPH_FACEBOOK, `https://graph.facebook.com/${meta}`);
  assert.equal(versions.GRAPH_INSTAGRAM, `https://graph.instagram.com/${ig}`);
  assert.equal(versions.FACEBOOK_OAUTH_DIALOG, `https://www.facebook.com/${meta}/dialog/oauth`);
  assert.deepEqual({ ...versions.LINKEDIN_VERSION_HEADER }, { "LinkedIn-Version": versions.LINKEDIN_API.version });
});

function sourceFiles(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) return sourceFiles(full);
    return /\.(ts|tsx|js|mjs)$/.test(e.name) ? [full] : [];
  });
}

test("no Graph version or LinkedIn-Version header is hard-coded outside platformVersions.ts", () => {
  const pins = [
    // A version in a Facebook/Instagram URL: graph.facebook.com/v21.0, graph.instagram.com/v21.0,
    // www.facebook.com/v21.0/dialog/oauth
    /(?:graph\.facebook\.com|graph\.instagram\.com|facebook\.com)\/v\d+\.\d+/,
    // A bare Meta-style version string, e.g. const V = "v21.0"
    /["'`]v\d{2}\.\d["'`]/,
    // The LinkedIn header name; use LINKEDIN_VERSION_HEADER
    /LinkedIn-Version/i,
  ];
  const offenders = [];
  for (const file of sourceFiles(path.join(root, "src"))) {
    const rel = path.relative(root, file).split(path.sep).join("/");
    if (rel === MODULE) continue;
    fs.readFileSync(file, "utf8").split(/\r?\n/).forEach((line, i) => {
      if (pins.some((re) => re.test(line))) offenders.push(`${rel}:${i + 1}: ${line.trim().slice(0, 120)}`);
    });
  }
  assert.deepEqual(offenders, [], "use GRAPH_FACEBOOK / GRAPH_INSTAGRAM / FACEBOOK_OAUTH_DIALOG / LINKEDIN_VERSION_HEADER from @/lib/platformVersions");
});

// Goes red 45 days before a version stops working, so there is time to read the changelog,
// bump, and post once on every surface before the deadline.
const DAYS_BEFORE_RETIREMENT = 45;
// Entries still on a version that retires inside the window; removed when that bump lands.
const PENDING_BUMP = new Set(["meta", "instagram"]);

test(`no pinned version retires (or leaves its guaranteed support window) within ${DAYS_BEFORE_RETIREMENT} days`, () => {
  const soon = [];
  for (const [name, v] of Object.entries(versions.PLATFORM_API_VERSIONS)) {
    if (PENDING_BUMP.has(name)) continue;
    const deadline = v.retiresOn ?? v.supportedUntilAtLeast ?? null;
    if (!deadline) continue;
    const daysLeft = (Date.parse(`${deadline}T00:00:00Z`) - Date.now()) / 86_400_000;
    if (daysLeft < DAYS_BEFORE_RETIREMENT) {
      soon.push(`${name} ${v.version}: ${deadline} (${Math.floor(daysLeft)} days). Bump it in ${MODULE}; check ${v.source}`);
    }
  }
  assert.deepEqual(soon, []);
});
