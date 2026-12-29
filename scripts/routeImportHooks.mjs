// Node ESM loader hooks for scripts/test-route-imports.mjs (registered by routeImportRunner.mjs).
//
// Every project file (inside the repo, outside node_modules) is transpiled with the `typescript`
// package to an ES module and evaluated for real, in true ES-module order. Every external package
// (next, @supabase/*, stripe, resend, zod, react, ...) is replaced by an inert stub, so no package
// code runs and nothing touches the network. Node built-ins load normally.
//
// Each entry point gets its own copy of the module graph: project URLs carry `?e=<entry>` and the
// tag is passed from parent to child, so the evaluation order seen by one route is never hidden by
// modules another route already finished evaluating.
//
// The hooks also record the static value-import graph between project files (type-only imports are
// erased by the transpiler, exactly as Next's compiler erases them) and send it to the runner on
// request.
import fs from "node:fs";
import path from "node:path";
import { createRequire, isBuiltin } from "node:module";
import { pathToFileURL, fileURLToPath } from "node:url";

let ROOT = "";
let ROOT_LC = "";
let ts;
const CODE_EXT = [".ts", ".tsx", ".mts", ".js", ".mjs", ".jsx"];
const TRY_EXT = ["", ".ts", ".tsx", ".js", ".mjs", ".jsx", ".json"];
const transpiled = new Map(); // abs path -> { source, imports }
const graph = new Map(); // repo-relative path -> Set(repo-relative path)
const stubNames = new Map(); // abs parent path + "\0" + specifier -> Set(name)

export async function initialize({ root, port }) {
  ROOT = path.resolve(root);
  ROOT_LC = ROOT.toLowerCase() + path.sep;
  ts = createRequire(import.meta.url)("typescript");
  port.on("message", (msg) => {
    if (msg === "graph") port.postMessage(Object.fromEntries([...graph].map(([k, v]) => [k, [...v].sort()])));
  });
}

const rel = (abs) => path.relative(ROOT, abs).split(path.sep).join("/");
const isProjectFile = (abs) => abs.toLowerCase().startsWith(ROOT_LC) && !abs.split(path.sep).includes("node_modules");

function fileOf(url) {
  if (!url || !url.startsWith("file:")) return null;
  const u = new URL(url);
  return { abs: fileURLToPath(u.href.split("?")[0]), tag: u.searchParams.get("e") };
}

function findFile(base) {
  for (const ext of TRY_EXT) {
    const f = base + ext;
    if (fs.existsSync(f) && fs.statSync(f).isFile()) return f;
  }
  for (const ext of TRY_EXT.slice(1)) {
    const f = path.join(base, "index" + ext);
    if (fs.existsSync(f) && fs.statSync(f).isFile()) return f;
  }
  return null;
}

// Project file a specifier points at, null for packages/built-ins, or throws if it points into
// the project but no file exists (a real, reportable failure).
function projectTarget(spec, parentAbs) {
  let base = null;
  if (spec.startsWith("@/")) base = path.join(ROOT, "src", spec.slice(2));
  else if ((spec.startsWith("./") || spec.startsWith("../")) && parentAbs) base = path.resolve(path.dirname(parentAbs), spec);
  if (base === null) return null;
  const f = findFile(base);
  if (!f) throw new Error(`Cannot resolve "${spec}" from ${parentAbs ? rel(parentAbs) : "?"}`);
  return f;
}

function isExternal(spec) {
  return !spec.startsWith("@/") && !spec.startsWith(".") && !spec.startsWith("file:") && !spec.startsWith("node:") && !isBuiltin(spec);
}

export async function resolve(spec, ctx, next) {
  const parent = fileOf(ctx.parentURL);
  if (parent && isProjectFile(parent.abs)) {
    const target = projectTarget(spec, parent.abs);
    if (target) {
      const tag = parent.tag ?? "0";
      return { url: `${pathToFileURL(target).href}?e=${tag}`, shortCircuit: true };
    }
    if (isExternal(spec)) {
      const names = stubNames.get(parent.abs + "\0" + spec) ?? new Set();
      return { url: `routestub:${encodeURIComponent(spec)}?n=${encodeURIComponent([...names].sort().join(","))}`, shortCircuit: true };
    }
  }
  return next(spec, ctx);
}

function importedNames(clause) {
  const names = [];
  if (!clause) return names;
  if (clause.name) names.push("default");
  const b = clause.namedBindings;
  if (b && ts.isNamedImports(b)) for (const el of b.elements) names.push((el.propertyName ?? el.name).text);
  return names;
}

// Static value imports/re-exports of transpiled JS (types are already erased).
function scanImports(js, fileName) {
  const sf = ts.createSourceFile(fileName, js, ts.ScriptTarget.ES2022, false, ts.ScriptKind.JS);
  const out = [];
  for (const st of sf.statements) {
    if (ts.isImportDeclaration(st) && ts.isStringLiteral(st.moduleSpecifier)) {
      out.push({ spec: st.moduleSpecifier.text, names: importedNames(st.importClause) });
    } else if (ts.isExportDeclaration(st) && st.moduleSpecifier && ts.isStringLiteral(st.moduleSpecifier)) {
      const c = st.exportClause;
      const names = c && ts.isNamedExports(c) ? c.elements.map((el) => (el.propertyName ?? el.name).text) : [];
      out.push({ spec: st.moduleSpecifier.text, names });
    }
  }
  return out;
}

function transpile(abs) {
  const hit = transpiled.get(abs);
  if (hit) return hit;
  const source = fs.readFileSync(abs, "utf8");
  const js = ts.transpileModule(source, {
    fileName: abs,
    compilerOptions: {
      module: ts.ModuleKind.ESNext,
      target: ts.ScriptTarget.ES2022,
      jsx: ts.JsxEmit.ReactJSX,
      esModuleInterop: true,
      isolatedModules: true,
      inlineSourceMap: true,
      inlineSources: true,
    },
  }).outputText;
  const deps = new Set();
  for (const { spec, names } of scanImports(js, abs)) {
    const target = (() => { try { return projectTarget(spec, abs); } catch { return null; } })();
    if (target) deps.add(rel(target));
    else if (isExternal(spec)) {
      const key = abs + "\0" + spec;
      const set = stubNames.get(key) ?? new Set();
      for (const n of names) if (n !== "default") set.add(n);
      stubNames.set(key, set);
    }
  }
  graph.set(rel(abs), deps);
  const entry = { source: js };
  transpiled.set(abs, entry);
  return entry;
}

const IDENT = /^[A-Za-z_$][\w$]*$/;

export async function load(url, ctx, next) {
  if (url.startsWith("routestub:")) {
    const u = new URL(url);
    const spec = decodeURIComponent(u.pathname);
    const names = (u.searchParams.get("n") || "").split(",").filter(Boolean);
    const lines = [`const s = globalThis.__routeImportStub(${JSON.stringify(spec)});`, "export default s;"];
    names.forEach((n, i) => lines.push(`const s${i} = s; export { s${i} as ${IDENT.test(n) ? n : JSON.stringify(n)} };`));
    return { format: "module", source: lines.join("\n"), shortCircuit: true };
  }
  const file = fileOf(url);
  if (file && isProjectFile(file.abs)) {
    const ext = path.extname(file.abs).toLowerCase();
    if (CODE_EXT.includes(ext)) return { format: "module", source: transpile(file.abs).source, shortCircuit: true };
    if (ext === ".json") return { format: "module", source: `export default ${fs.readFileSync(file.abs, "utf8")};`, shortCircuit: true };
    // Any other asset a project file imports (css, svg, md): an inert default export.
    return { format: "module", source: `export default globalThis.__routeImportStub(${JSON.stringify(rel(file.abs))});`, shortCircuit: true };
  }
  return next(url, ctx);
}
