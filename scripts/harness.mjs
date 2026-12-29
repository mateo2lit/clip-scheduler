// Shared test harness: loads real route/lib code with mocked imports, database and network.
// Any unmocked import or network call fails the test. Not a test file itself (no `test-` prefix).
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";
// Named nodeCrypto so loadModule's sandbox keeps the global (web) `crypto`.
import nodeCrypto from "node:crypto";
import ts from "typescript";
import * as zod from "zod";

export const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

// Import-free project modules with no database or network of their own: tests use the real ones.
export const plainModules = {
  "@/lib/freePosts": await import("../src/lib/freePosts.ts"),
  "@/lib/memberAccess": await import("../src/lib/memberAccess.ts"),
  "@/lib/postingRules": await import("../src/lib/postingRules.ts"),
  "@/lib/needsReconnect": await import("../src/lib/needsReconnect.ts"),
  "@/lib/freshAccountToken": await import("../src/lib/freshAccountToken.ts"),
  "@/lib/blueskyCaption": await import("../src/lib/blueskyCaption.ts"),
};
for (const [name, mod] of Object.entries({ ...plainModules })) plainModules[name.replace("@/lib/", "./")] = mod;
// The nightly job runs the API cleanup too; scripts/test-api-cleanup.mjs tests that on its own.
plainModules["@/lib/services/apiCleanup"] = { runApiCleanup: async () => ({ errors: [] }) };

/**
 * Transpiles `relative` (from the repo root) to CommonJS and runs it in a sandbox.
 * `require(spec)` answers from `mocks`; `fetch` answers from `network` entries in order
 * (`{ status, body, inspect(url, options) }`). `console` replaces the silent console; `Date` replaces
 * the clock (a Date subclass, e.g. one whose `now()` moves on).
 */
export function loadModule(relative, mocks, { env = {}, network = [], console: sandboxConsole, Date: DateImpl = Date } = {}) {
  const pendingNetwork = [...network];
  const requests = [];
  const source = fs.readFileSync(path.join(root, relative), "utf8");
  const compiled = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 }, fileName: relative,
  }).outputText;
  const exports = {};
  const context = vm.createContext({
    exports, URL, URLSearchParams, Request, Response, Headers, Promise, Buffer, Uint8Array, Date: DateImpl, JSON, Math, crypto,
    atob, btoa, AbortController, setTimeout, clearTimeout,
    process: { env },
    console: sandboxConsole ?? { error() {}, warn() {}, log() {} },
    require(specifier) {
      if (Object.hasOwn(mocks, specifier)) return mocks[specifier];
      if (specifier === "@/lib/workerSecret") {
        return { getWorkerSecret: () => (env.WORKER_SECRET ?? "").trim(), getCronSecret: () => (env.CRON_SECRET ?? "").trim() };
      }
      if (Object.hasOwn(plainModules, specifier)) return plainModules[specifier];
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
  new vm.Script(compiled, { filename: relative }).runInContext(context, { timeout: 30000 });
  return { exports, requests, pendingNetwork };
}

/**
 * The columns the live `uploads` table has. Selecting any other name fails the whole query there,
 * so the fakes refuse it too (pass this as `columns` to fakeSupabase).
 */
export const UPLOAD_COLUMNS = ["id", "user_id", "team_id", "bucket", "file_path", "file_size", "storage_deleted", "created_at",
  "render_status", "render_job_id", "render_started_at"];

function unknownUploadColumn(table, q) {
  if (table !== "uploads" || q.payload) return null;
  const list = q.args.find(([op]) => op === "select")?.[1];
  if (typeof list !== "string") return null;
  return list.split(",").map((c) => c.trim()).find((c) => c !== "*" && !UPLOAD_COLUMNS.includes(c)) ?? null;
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
        const unknown = unknownUploadColumn(t, q);
        if (unknown) return { data: null, error: { code: "42703", message: `column uploads.${unknown} does not exist` } };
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

// ── Posting worker ───────────────────────────────────────────────────────────

const renderGateModule = await import("../src/lib/renderGate.ts");
const groupSummaryModule = await import("../src/lib/groupSummary.ts");
const ownershipModule = await import("../src/lib/ownership.ts");

/**
 * Loads the posting worker (run-scheduled) against `db` with every platform library stubbed.
 * The stubs record what they were asked to do in `calls`; `overrides[specifier]` replaces a stub.
 * `Date` replaces the worker's clock.
 * The claim-time approval check (src/lib/services/claimApproval.ts) is the real module on the same
 * `db`, with `env` (publish modes) and the approval email recorded in `calls.approvalEmails`.
 */
export async function loadWorker(db, overrides = {}, { Date: DateImpl = Date, env = {} } = {}) {
  const calls = { youtube: [], youtubeApi: [], tiktokToken: [], instagram: [], comments: [], bluesky: [], summaries: [], approvalEmails: [] };
  const noop = async () => {};
  const none = () => ({});
  const mocks = {
    "next/server": nextServer,
    "@/lib/supabaseAdmin": { supabaseAdmin: db },
    "@/lib/renderGate": renderGateModule,
    "@/lib/groupSummary": groupSummaryModule,
    "@/lib/ownership": ownershipModule,
    "@/lib/youtubeUpload": {
      CATEGORY_IDS: {},
      uploadSupabaseVideoToYouTube: async (a) => (calls.youtube.push(a), { youtubeVideoId: "yt-1" }),
    },
    "@/lib/youtube": {
      getYouTubeOAuthClient: async (a) => (calls.youtubeApi.push(a), {}),
      getYouTubeApi: () => ({
        videos: { list: async () => ({ data: { items: [{ processingDetails: { processingStatus: "succeeded" }, status: {} }] } }) },
      }),
    },
    "@/lib/tiktok": {
      getTikTokAccessToken: async (a) => (calls.tiktokToken.push(a), { accessToken: "a2", refreshToken: "r2", expiresAt: new Date() }),
    },
    "@/lib/tiktokUpload": { checkTikTokPublishStatus: async () => ({ status: "posted" }) },
    "@/lib/instagramUpload": {
      checkAndPublishInstagramContainer: async (a) => (calls.instagram.push(a), { status: "posted", instagramMediaId: "m1" }),
      postInstagramFirstComment: async (a) => (calls.comments.push(a), true),
    },
    "@/lib/blueskyUpload": {
      checkBlueskyVideoJob: async () => ({ status: "done", blob: {} }),
      publishBlueskyVideoPost: async (a) => (calls.bluesky.push(a), { uri: "at://p", accessJwt: "a", refreshJwt: "r" }),
    },
    "@/lib/email": {
      sendPostSuccessEmail: noop,
      sendPostFailedEmail: noop,
      sendReconnectEmail: noop,
      sendGroupSummaryEmail: async (...a) => calls.summaries.push(a),
    },
    "@/lib/postOptions": {
      tiktokPostInfoExtras: none,
      youtubeExtras: none,
      instagramContainerExtras: none,
      blueskyExtras: none,
      pinterestExtras: none,
      xExtras: none,
      linkedinExtras: none,
      hasCoverFrame: () => false,
    },
    "@/lib/facebookUpload": {},
    "@/lib/linkedinUpload": {},
    "@/lib/xUpload": {},
    "@/lib/pinterestUpload": {},
    "@/lib/snapchatUpload": {},
    "@/lib/services/postRows": loadTs("src/lib/services/postRows.ts"),
    "@/lib/services/claimApproval": loadTs("src/lib/services/claimApproval.ts", {
      env,
      mocks: {
        "@/lib/supabaseAdmin": { supabaseAdmin: db },
        "next/server": nextServer,
        "@/lib/email": { sendApprovalNeededEmail: async (...a) => (calls.approvalEmails.push(a), true) },
      },
    }),
    ...overrides,
  };
  const { exports } = loadModule("src/app/api/worker/run-scheduled/route.ts", mocks, { env: { WORKER_SECRET: "s", ...env }, Date: DateImpl });
  return { exports, calls };
}

export const workerReq = () => new Request("https://clipdash.test/api/worker/run-scheduled?token=s", { method: "POST" });

/**
 * A `fakeDb` shaped for the worker: due posts, processing posts, one account, one upload, sibling rows.
 * `rowsForUpload` is the list of rows for the upload, or a function returning the whole response.
 */
export function workerDb({ due = [], igProcessing = [], account = null, upload = {}, rowsForUpload = [], rowsForGroup = [] } = {}) {
  return fakeDb({
    scheduled_posts: (q) => {
      // An update of one post changes that row; the sweeps (no id) find nothing.
      if (q.payload) return { data: eqArg(q, "id") ? [{ id: eqArg(q, "id") }] : [] };
      if (eqArg(q, "status") === "ig_processing") return { data: igProcessing };
      if (q.ops.includes("lte")) return { data: due };
      if (eqArg(q, "upload_id")) return typeof rowsForUpload === "function" ? rowsForUpload(q) : { data: rowsForUpload };
      if (eqArg(q, "group_id")) return { data: rowsForGroup };
      return { data: [] };
    },
    uploads: (q) => q.payload
      ? { data: null }
      : { data: { id: "up1", bucket: "clips", file_path: "t/x.mp4", file_size: 10, render_status: null, ...upload } },
    platform_accounts: (q) => {
      if (q.payload) return { data: null };
      if (q.ops.includes("limit")) return { data: account ? [account] : [] };
      return { data: account };
    },
    notification_preferences: () => ({ data: null }),
  });
}

export const duePost = (over = {}) => ({
  id: "p1", user_id: "u", team_id: "t", upload_id: "up1", provider: "youtube", status: "scheduled",
  platform_account_id: "a1", title: "T", description: "", group_id: null, youtube_settings: {},
  privacy_status: "private", ...over,
});

export const teamAccount = (over = {}) => ({ id: "a1", refresh_token: "r", access_token: "a", team_id: "t", user_id: "u", ...over });

// Compiles a project TS module and everything it imports from the project into one vm sandbox.
// External packages must be mocked, except zod and node:crypto, which are passed through.
// Network calls throw unless `fetch` is given.
const PASS_THROUGH = { "node:crypto": nodeCrypto, crypto: nodeCrypto, zod };
const tsCompiled = new Map();

function compileTs(rel) {
  if (!tsCompiled.has(rel)) {
    const source = fs.readFileSync(path.join(root, rel), "utf8");
    tsCompiled.set(rel, ts.transpileModule(source, {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true },
      fileName: rel,
    }).outputText);
  }
  return tsCompiled.get(rel);
}

function resolveProject(from, spec) {
  let base;
  if (spec.startsWith("@/")) base = path.posix.join("src", spec.slice(2));
  else if (spec.startsWith("./") || spec.startsWith("../")) base = path.posix.join(path.posix.dirname(from), spec);
  else return null;
  for (const candidate of [base, `${base}.ts`, `${base}.tsx`, `${base}/index.ts`]) {
    const abs = path.join(root, candidate);
    if (fs.existsSync(abs) && fs.statSync(abs).isFile()) return candidate;
  }
  throw new Error(`Cannot resolve ${spec} from ${from}`);
}

export function fixedDate(nowMs) {
  return class FixedDate extends Date {
    constructor(...args) { super(...(args.length ? args : [nowMs])); }
    static now() { return nowMs; }
  };
}

export function loadTs(rel, { mocks = {}, env = {}, now, fetch, console: consoleMock } = {}) {
  const cache = new Map();
  const shared = {
    Request, Response, Headers, URL, URLSearchParams, TextEncoder, TextDecoder, Buffer, AbortController, AbortSignal,
    setTimeout, clearTimeout, structuredClone, Intl, crypto: globalThis.crypto, atob, btoa,
    Date: now === undefined ? Date : fixedDate(now),
    process: { env: { ...env }, cwd: () => root },
    console: consoleMock ?? { error() {}, warn() {}, log() {}, info() {} },
    fetch: fetch ?? (() => { throw new Error("Unmocked network call blocked"); }),
  };
  const run = (file) => {
    if (cache.has(file)) return cache.get(file).exports;
    const module = { exports: {} };
    cache.set(file, module);
    const context = vm.createContext({
      ...shared, module, exports: module.exports,
      require(spec) {
        if (Object.hasOwn(mocks, spec)) return mocks[spec];
        if (Object.hasOwn(PASS_THROUGH, spec)) return PASS_THROUGH[spec];
        const target = resolveProject(file, spec);
        if (target) return run(target);
        throw new Error(`Unmocked import blocked: ${spec}`);
      },
    });
    new vm.Script(compileTs(file), { filename: file }).runInContext(context, { timeout: 30000 });
    return module.exports;
  };
  return run(rel);
}

export async function callRoute(handler, { method = "GET", url = "https://clipdash.test/", headers = {}, body, params = {} } = {}) {
  const init = { method, headers: { ...(body === undefined ? {} : { "content-type": "application/json" }), ...headers } };
  if (body !== undefined) init.body = typeof body === "string" ? body : JSON.stringify(body);
  const res = await handler(new Request(url, init), { params: Promise.resolve(params) });
  const text = await res.text();
  let json = null;
  try { json = text ? JSON.parse(text) : null; } catch { json = text; }
  return { status: res.status, headers: res.headers, body: json };
}

// The posting worker's approval check, for tests that load the worker without loadWorker (which uses
// the real one): every post may go out. Its small row helper is the real module.
plainModules["@/lib/services/postRows"] = loadTs("src/lib/services/postRows.ts");
plainModules["@/lib/services/claimApproval"] = { approvalAtClaim: async () => "publish" };
