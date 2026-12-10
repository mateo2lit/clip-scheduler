// Child process for scripts/test-route-imports.mjs. Do not run it on its own unless debugging:
//   node scripts/routeImportRunner.mjs <repo root>   (stdin: JSON array of repo-relative entry files)
// Prints one JSON object: { results: [{ entry, ok, error? }], graph: { file: [deps] }, ms }.
import fs from "node:fs";
import path from "node:path";
import { register } from "node:module";
import { MessageChannel } from "node:worker_threads";
import { pathToFileURL, fileURLToPath } from "node:url";

const root = path.resolve(process.argv[2]);
const entries = JSON.parse(fs.readFileSync(0, "utf8"));
process.setSourceMapsEnabled(true);
// Production builds evaluate routes with these set; supabaseAdmin.ts throws at load without them.
process.env.NEXT_PUBLIC_SUPABASE_URL = "http://supabase.invalid";
process.env.SUPABASE_SERVICE_ROLE_KEY = "route-import-test";

// The inert stand-in for every external package: any property, call or `new` returns the stub
// again; it is not thenable, converts to a string, and iterates as empty.
globalThis.__routeImportStub = (name) => {
  const target = function stub() {};
  const proxy = new Proxy(target, {
    get(t, key) {
      if (key === Symbol.toPrimitive) return () => `[stub ${name}]`;
      if (key === Symbol.iterator) return function* () {};
      if (key === Symbol.asyncIterator) return async function* () {};
      if (key === "then") return undefined;
      if (key === "prototype") return t.prototype;
      if (key === "toString" || key === "toJSON") return () => `[stub ${name}]`;
      return proxy;
    },
    apply: () => proxy,
    construct: () => proxy,
  });
  return proxy;
};
globalThis.fetch = () => { throw new Error("route import test: network call at module load"); };

const { port1, port2 } = new MessageChannel();
register(pathToFileURL(path.join(path.dirname(fileURLToPath(import.meta.url)), "routeImportHooks.mjs")).href, {
  data: { root, port: port2 },
  transferList: [port2],
});

// Stack traces name files by URL or (through the inline source maps) by OS path; show them
// relative to the repo, without the per-entry `?e=` tag.
const rootPrefixes = [pathToFileURL(root).href + "/", root + path.sep, root.split(path.sep).join("/") + "/"];
const clean = (text) => {
  let out = String(text);
  for (const p of rootPrefixes) out = out.split(p).join("").split(p.toLowerCase()).join("");
  return out.replace(/\?e=\d+/g, "").replace(/(?:src|scripts)\\[^\s)'":]+/g, (m) => m.split("\\").join("/"));
};

const started = Date.now();
const results = [];
for (const [i, entry] of entries.entries()) {
  const url = `${pathToFileURL(path.join(root, entry)).href}?e=${i}`;
  try {
    await import(url);
    results.push({ entry, ok: true });
  } catch (e) {
    const stack = clean(e?.stack ?? String(e)).split("\n");
    const at = stack.find((l) => /^\s+at .*\bsrc\//.test(l));
    results.push({ entry, ok: false, error: `${e?.constructor?.name ?? "Error"}: ${clean(e?.message ?? e)}${at ? `\n    ${at.trim()}` : ""}` });
  }
}
const ms = Date.now() - started;

const graph = await new Promise((resolve) => {
  port1.once("message", resolve);
  port1.postMessage("graph");
});
port1.close();
process.stdout.write(JSON.stringify({ results, graph, ms }));
process.exit(0);
