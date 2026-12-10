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

// ── Posting worker ───────────────────────────────────────────────────────────

const renderGateModule = await import("../src/lib/renderGate.ts");
const groupSummaryModule = await import("../src/lib/groupSummary.ts");
const ownershipModule = await import("../src/lib/ownership.ts");

/**
 * Loads the posting worker (run-scheduled) against `db` with every platform library stubbed.
 * The stubs record what they were asked to do in `calls`; `overrides[specifier]` replaces a stub.
 * `Date` replaces the worker's clock.
 */
export async function loadWorker(db, overrides = {}, { Date: DateImpl = Date } = {}) {
  const calls = { youtube: [], youtubeApi: [], tiktokToken: [], instagram: [], bluesky: [], summaries: [] };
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
    ...overrides,
  };
  const { exports } = loadModule("src/app/api/worker/run-scheduled/route.ts", mocks, { env: { WORKER_SECRET: "s" }, Date: DateImpl });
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
      if (q.payload) return q.payload.status === "posting" ? { data: [{ id: eqArg(q, "id") }] } : { data: [] };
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
