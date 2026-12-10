// Shared test harness: loads real route/lib code with mocked imports, database and network.
// Any unmocked import or network call fails the test. Not a test file itself (no `test-` prefix).
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";
import ts from "typescript";

export const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

/**
 * Transpiles `relative` (from the repo root) to CommonJS and runs it in a sandbox.
 * `require(spec)` answers from `mocks`; `fetch` answers from `network` entries in order
 * (`{ status, body, inspect(url, options) }`).
 */
export function loadModule(relative, mocks, { env = {}, network = [] } = {}) {
  const pendingNetwork = [...network];
  const requests = [];
  const source = fs.readFileSync(path.join(root, relative), "utf8");
  const compiled = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 }, fileName: relative,
  }).outputText;
  const exports = {};
  const context = vm.createContext({
    exports, URL, URLSearchParams, Request, Response, Headers, Promise, Buffer, Uint8Array, Date, JSON, Math, crypto,
    atob, btoa, AbortController, setTimeout, clearTimeout,
    process: { env },
    console: { error() {}, warn() {}, log() {} },
    require(specifier) {
      if (Object.hasOwn(mocks, specifier)) return mocks[specifier];
      if (specifier === "@/lib/workerSecret") {
        return { getWorkerSecret: () => (env.WORKER_SECRET ?? "").trim(), getCronSecret: () => (env.CRON_SECRET ?? "").trim() };
      }
      throw new Error(`Unmocked import blocked: ${specifier}`);
    },
    async fetch(url, options) {
      requests.push({ url: new URL(String(url)), options });
      const next = pendingNetwork.shift();
      if (!next) throw new Error(`Unmocked network call blocked: ${url}`);
      next.inspect?.(new URL(String(url)), options);
      // A 204 may not carry a body.
      if (next.status === 204) return new Response(null, { status: 204 });
      return Response.json(next.body ?? {}, { status: next.status ?? 200 });
    },
  });
  new vm.Script(compiled, { filename: relative }).runInContext(context, { timeout: 3000 });
  return { exports, requests, pendingNetwork };
}

/**
 * Minimal chainable Supabase stand-in. Records every query as `{ table, ops, args, payload }`
 * and answers from `responses[table](q)`; storage calls are recorded in `storageCalls` and
 * answered from `responses["storage:" + op](bucket, ...args)`.
 */
export function fakeDb(responses) {
  const queries = [];
  const storageCalls = [];
  const storageOp = (bucket, op) => async (...args) => {
    storageCalls.push({ bucket, op, args });
    return responses["storage:" + op]?.(bucket, ...args)
      ?? (op === "remove" ? { data: [], error: null } : { data: null, error: null });
  };
  return {
    queries,
    storageCalls,
    storage: {
      from: (bucket) => ({
        info: storageOp(bucket, "info"),
        remove: storageOp(bucket, "remove"),
        createSignedUrl: storageOp(bucket, "createSignedUrl"),
        list: storageOp(bucket, "list"),
        upload: storageOp(bucket, "upload"),
      }),
    },
    auth: { admin: { getUserById: async () => ({ data: { user: { email: "user@example.invalid" } } }) } },
    from(table) {
      // The worker's "which uploads are still rendering?" list query gets a list in production;
      // responders written for single-row upload lookups shouldn't have to know about it.
      const answer = (t, q) => {
        const r = responses[t]?.(q) ?? { data: null, error: null };
        const isRenderingList = t === "uploads" && q.args.some(([op, c, v]) => op === "eq" && c === "render_status" && v === "rendering");
        return isRenderingList && !Array.isArray(r.data) ? { data: [], error: null } : r;
      };
      const q = { table, ops: [], args: [], payload: null };
      queries.push(q);
      const chain = new Proxy({}, {
        get(_, prop) {
          if (prop === "then") {
            return (resolve, reject) => Promise.resolve(answer(table, q)).then(resolve, reject);
          }
          return (...args) => {
            q.ops.push(prop);
            q.args.push([prop, ...args]);
            if (prop === "upsert" || prop === "update" || prop === "insert") q.payload = args[0];
            return chain;
          };
        },
      });
      return chain;
    },
  };
}

export const nextServer = {
  NextResponse: {
    json: (body, init) => Response.json(body, init),
    redirect: (url) => ({ redirectedTo: String(url) }),
    next: () => ({ passedThrough: true, cookies: { set() {} } }),
  },
};

/** Mock for "@/lib/teamAuth" that signs every request in as `ctx` ({ userId, teamId, role }). */
export function teamAuthAs(ctx) {
  return {
    getTeamContext: async () => ({ ok: true, ctx }),
    requireOwner(role) {
      if (role !== "owner") {
        return Response.json({ ok: false, error: "Only the team owner can perform this action" }, { status: 403 });
      }
      return null;
    },
    requireOwnerOrAdmin(role) {
      if (role !== "owner" && role !== "admin") {
        return Response.json({ ok: false, error: "Only owners and admins can perform this action" }, { status: 403 });
      }
      return null;
    },
  };
}

/** The value passed to `.eq(col, value)` in a recorded query, or undefined. */
export const eqArg = (q, col) => q.args.find(([op, c]) => op === "eq" && c === col)?.[2];
