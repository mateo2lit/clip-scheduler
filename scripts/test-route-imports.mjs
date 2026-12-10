// Run: node --test scripts/test-route-imports.mjs
// Every route (src/app/**/route.ts) and src/middleware.ts must load under real ES-module
// evaluation order. Next's webpack build keeps ES-module semantics, so an import cycle whose
// top-level code reads a binding from the other side throws at load (`ReferenceError: Cannot
// access 'X' before initialization`) and the whole route is dead: in Dec 2026 a cycle between
// services/posts.ts and services/approvals.ts meant the posting worker could not load at all.
// The other tests cannot see this: scripts/harness.mjs transpiles to CommonJS, where a cycle
// quietly yields `undefined` instead of throwing.
//
// scripts/routeImportRunner.mjs evaluates every project module for real (transpiled by the
// `typescript` package, with ESM order) and replaces every external package with an inert stub
// (scripts/routeImportHooks.mjs), one isolated module graph per entry point, in one child process.
//
// What this proves: import ORDER only. Because every package is an inert stub, a route that
// loads here can still fail with the real packages (a wrong export name, a package that throws at
// load); that is not tested here.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const scripts = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(scripts, "..");
const RUNNER = path.join(scripts, "routeImportRunner.mjs");

// Entry points that cannot be loaded this way for a reason unrelated to import order, by exact
// repo-relative path, each with the reason. (None today.)
const EXCLUDED = new Map([]);

function routeFiles(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) return routeFiles(full);
    return /^route\.tsx?$/.test(e.name) ? [full] : [];
  });
}

function entryPoints(base) {
  const toRel = (f) => path.relative(base, f).split(path.sep).join("/");
  const entries = routeFiles(path.join(base, "src", "app")).map(toRel);
  for (const f of ["src/middleware.ts", "src/instrumentation.ts"]) if (fs.existsSync(path.join(base, f))) entries.push(f);
  return entries.sort();
}

function loadAll(base, entries) {
  const r = spawnSync(process.execPath, [RUNNER, base], {
    input: JSON.stringify(entries), encoding: "utf8", maxBuffer: 64 * 1024 * 1024, timeout: 120_000,
  });
  if (r.status !== 0) throw new Error(`route import runner exited ${r.status ?? r.signal}\n${r.stderr}`);
  return JSON.parse(r.stdout);
}

const describeFailures = (results) =>
  results.filter((r) => !r.ok).map((r) => `${r.entry}\n    ${r.error.split("\n").join("\n    ")}`);

// Strongly connected components with more than one module (or a module importing itself).
function cycles(graph) {
  let index = 0;
  const idx = new Map(), low = new Map(), stack = [], onStack = new Set(), out = [];
  const visit = (v) => {
    idx.set(v, index); low.set(v, index); index++; stack.push(v); onStack.add(v);
    for (const w of graph[v] ?? []) {
      if (!idx.has(w)) { visit(w); low.set(v, Math.min(low.get(v), low.get(w))); }
      else if (onStack.has(w)) low.set(v, Math.min(low.get(v), idx.get(w)));
    }
    if (low.get(v) === idx.get(v)) {
      const scc = [];
      let w;
      do { w = stack.pop(); onStack.delete(w); scc.push(w); } while (w !== v);
      if (scc.length > 1 || (graph[v] ?? []).includes(v)) out.push(scc.sort());
    }
  };
  for (const v of Object.keys(graph).sort()) if (!idx.has(v)) visit(v);
  return out;
}

test("import order only (packages are inert stubs): the loader catches a top-level read across an import cycle, per entry point", () => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), "route-imports-"));
  try {
    const write = (rel, text) => {
      fs.mkdirSync(path.dirname(path.join(base, rel)), { recursive: true });
      fs.writeFileSync(path.join(base, rel), text);
    };
    // Same shape as the Dec 2026 bug: posts imports approvals for a function; approvals reads a
    // posts constant at its top level.
    write("src/lib/posts.ts", `import { notify } from "./approvals";\nexport const COLS: string = "id";\nexport function create() { return notify(); }\n`);
    write("src/lib/approvals.ts", `import { COLS } from "./posts";\nexport const SELECT = \`\${COLS}, x\`;\nexport function notify() { return SELECT; }\n`);
    // Loads approvals first, so posts finishes before approvals reads COLS: fine.
    write("src/app/ok/route.ts", `import { NextResponse } from "next/server";\nimport Stripe from "stripe";\nimport type { Foo } from "nowhere-at-all";\nimport { SELECT } from "@/lib/approvals";\nconst stripe = new Stripe("k", { apiVersion: "x" });\nconst cfg: Foo | null = null;\nexport const GET = () => NextResponse.json({ SELECT, cfg, live: \`\${stripe}\` });\n`);
    // Loads posts first: approvals runs before COLS is initialised.
    write("src/app/bad/route.ts", `import { create } from "@/lib/posts";\nexport const GET = create;\n`);
    // ok runs first, so the bad entry fails only if each entry gets its own module graph.
    const run = loadAll(base, ["src/app/ok/route.ts", "src/app/bad/route.ts"]);
    assert.deepEqual(run.results.map((r) => [r.entry, r.ok]), [["src/app/ok/route.ts", true], ["src/app/bad/route.ts", false]]);
    const bad = run.results[1].error;
    assert.match(bad, /^ReferenceError: Cannot access 'COLS' before initialization/);
    assert.match(bad, /src\/lib\/approvals\.ts:2:/);
    assert.deepEqual(cycles(run.graph), [["src/lib/approvals.ts", "src/lib/posts.ts"]]);
  } finally {
    fs.rmSync(base, { recursive: true, force: true });
  }
});

const entries = entryPoints(root);
const run = loadAll(root, entries.filter((e) => !EXCLUDED.has(e)));

test("found the route entry points, including the posting worker and the v1 API", () => {
  assert.ok(entries.length > 100, `only ${entries.length} entry points found`);
  for (const e of ["src/app/api/worker/run-scheduled/route.ts", "src/app/api/v1/posts/route.ts", "src/middleware.ts"]) {
    assert.ok(entries.includes(e), `${e} missing`);
  }
  for (const e of EXCLUDED.keys()) assert.ok(entries.includes(e), `excluded entry ${e} no longer exists`);
  assert.equal(run.results.length, entries.length - EXCLUDED.size);
});

test("import order only (packages are inert stubs): every route and the middleware load under real ES-module evaluation order", (t) => {
  t.diagnostic(`${run.results.length} entry points evaluated in ${run.ms} ms`);
  for (const c of cycles(run.graph)) t.diagnostic(`import cycle: ${c.join(" <-> ")}`);
  const failures = describeFailures(run.results);
  assert.equal(failures.length, 0, `${failures.length} entry point(s) throw at module load:\n${failures.join("\n")}`);
});
