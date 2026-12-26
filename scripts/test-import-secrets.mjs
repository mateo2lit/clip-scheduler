// Run: node --test scripts/test-import-secrets.mjs
// The repo is public, so workflow_dispatch inputs and run logs are public. These tests prove the
// clip import never hands WORKER_SECRET to the runner: Kick MP4s get a signed, expiring proxy link,
// the proxy only accepts that signature, and import-clip.yml never pastes values into its scripts.
import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import * as hosts from "../src/lib/blockedImportHosts.ts";
import * as activeJobs from "../src/lib/activeJobs.ts";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const SECRET = "worker-secret-value-123";
const SITE = "https://clipdash.test";
const CDN_MP4 = "https://clips.kick.com/clip_01ABC/video.mp4?x=1&y=2";

/** Transpiles a TS module and runs it with the given mocks; unmocked imports and network calls throw. */
function loadModule(relative, mocks, { network = [], env = {} } = {}) {
  const pendingNetwork = [...network];
  const requests = [];
  const source = fs.readFileSync(path.join(root, relative), "utf8");
  const compiled = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 }, fileName: relative,
  }).outputText;
  const exports = {};
  const context = vm.createContext({
    exports, URL, URLSearchParams, Request, Response, Headers, Promise, Buffer,
    AbortController, setTimeout, clearTimeout, Date,
    process: { env },
    console: { error() {}, warn() {}, log() {} },
    require(specifier) {
      if (specifier === "crypto") return crypto;
      if (Object.hasOwn(mocks, specifier)) return mocks[specifier];
      if (specifier === "@/lib/workerSecret") return { getWorkerSecret: () => (env.WORKER_SECRET ?? "").trim(), getCronSecret: () => (env.CRON_SECRET ?? "").trim() };
      throw new Error(`Unmocked import blocked: ${specifier}`);
    },
    async fetch(url, options) {
      requests.push({ url: String(url), options });
      const next = pendingNetwork.shift();
      if (!next) throw new Error(`Unmocked network call blocked: ${url}`);
      if (next.raw) return next.raw;
      return Response.json(next.body ?? {}, { status: next.status ?? 200 });
    },
  });
  new vm.Script(compiled, { filename: relative }).runInContext(context, { timeout: 30000 });
  return { exports, requests, pendingNetwork };
}

const env = { WORKER_SECRET: SECRET, GITHUB_PAT: "ghp_test", GITHUB_REPO: "owner/repo", NEXT_PUBLIC_SITE_URL: SITE };
const signing = () => loadModule("src/lib/kickProxySignature.ts", {}, { env }).exports;

/** Answers every query per table and records each `.insert(payload)` in `inserts[table]`. */
function fakeDb() {
  const inserts = {};
  const answers = {
    teams: { data: { plan: "creator", plan_status: "active" }, error: null },
    uploads: { data: [], error: null },
    import_jobs: { data: { id: "job-1" }, error: null },
    import_job_secrets: { data: null, error: null },
  };
  return {
    inserts,
    from(table) {
      const chain = new Proxy({}, {
        get(_, prop) {
          if (prop === "then") return (resolve) => resolve(answers[table]);
          return (...args) => {
            if (prop === "insert") (inserts[table] ??= []).push(args[0]);
            return chain;
          };
        },
      });
      return chain;
    },
  };
}

async function importKickClip(clipUrl) {
  const db = fakeDb();
  const route = loadModule("src/app/api/imports/route.ts", {
    "next/server": { NextResponse: { json: (body, init) => Response.json(body, init) } },
    "@/lib/supabaseAdmin": { supabaseAdmin: db },
    "@/lib/teamAuth": { getTeamContext: async () => ({ ok: true, ctx: { userId: "user-1", teamId: "team-1" } }) },
    "@/lib/storageLimits": { storageLimitBytes: () => 1e12 },
    "@/lib/kickProxySignature": signing(),
    "@/lib/blockedImportHosts": hosts,
    "@/lib/activeJobs": activeJobs,
  }, {
    env,
    network: [
      { body: { ok: true, clip_url: clipUrl, title: "Big play", duration: 42 } }, // kick-proxy (Vercel → Vercel)
      { body: {} }, // GitHub workflow_dispatch
    ],
  });
  const res = await route.exports.POST(new Request(`${SITE}/api/imports`, {
    method: "POST", body: JSON.stringify({ url: "https://kick.com/streamer/clips/clip_01ABC" }),
  }));
  assert.equal(res.status, 200, await res.clone().text());
  const dispatch = route.requests.find((r) => r.url.includes("/actions/workflows/import-clip.yml/dispatches"));
  assert.ok(dispatch, "workflow was dispatched");
  return {
    body: dispatch.options.body,
    inputs: JSON.parse(dispatch.options.body).inputs,
    secret: db.inserts.import_job_secrets?.[0]?.secret,
  };
}

function assertNoSecret(text) {
  for (const form of [SECRET, encodeURIComponent(SECRET), Buffer.from(SECRET).toString("base64")]) {
    assert.ok(!text.includes(form), `dispatch body leaks WORKER_SECRET (${form})`);
  }
  assert.ok(!/[?&]token=/.test(text), "dispatch body carries a token= parameter");
}

test("Kick MP4 import stores a signed proxy link and dispatches the job id only, never WORKER_SECRET", async () => {
  const { body, inputs, secret } = await importKickClip(CDN_MP4);
  assert.deepEqual(inputs, { job_id: "job-1" });
  assertNoSecret(body);
  const link = new URL(secret);
  assert.equal(link.origin + link.pathname, `${SITE}/api/kick-video-proxy`);
  assert.equal(link.searchParams.get("url"), CDN_MP4);
  const verified = signing().verifyKickVideoProxyParams(link.searchParams);
  assert.equal(verified.ok, true);
  assert.equal(verified.url, CDN_MP4);
});

test("Kick HLS import stores the CDN URL and dispatches the job id only, with no secret", async () => {
  const hls = "https://clips.kick.com/clip_01ABC/playlist.m3u8";
  const { body, inputs, secret } = await importKickClip(hls);
  assert.deepEqual(inputs, { job_id: "job-1" });
  assertNoSecret(body);
  assert.equal(secret, hls);
});

function proxyRequest(query) {
  const nextUrl = new URL(`${SITE}/api/kick-video-proxy?${query}`);
  return { nextUrl, headers: new Headers() };
}

function loadProxy(network = []) {
  return loadModule("src/app/api/kick-video-proxy/route.ts", {
    "next/server": {},
    "@/lib/kickProxySignature": signing(),
    "@/lib/blockedImportHosts": hosts,
  }, { env, network });
}

test("kick-video-proxy refuses a validly signed link to a host outside Kick's CDN, without fetching it", async () => {
  for (const target of ["https://evil.example/clip.mp4", "https://www.youtube.com/clip.mp4", "http://clips.kick.com/clip.mp4"]) {
    const link = new URL(signing().signKickVideoProxyUrl(SITE, target));
    const proxy = loadProxy();
    const res = await proxy.exports.GET(proxyRequest(link.searchParams));
    assert.equal(res.status, 403, target);
    assert.equal(proxy.requests.length, 0, `${target} was fetched`);
  }
});

// ── kick-proxy (resolves a Kick clip to its CDN link) ────────────────────────
function loadKickProxy(network = []) {
  return loadModule("src/app/api/kick-proxy/route.ts", { "@/lib/blockedImportHosts": hosts }, { env, network });
}
const kickProxyReq = (pageUrl, { clipId = "clip_01ABC", auth = `Bearer ${SECRET}`, query = {} } = {}) =>
  new Request(`${SITE}/api/kick-proxy?${new URLSearchParams({
    clipId, ...(pageUrl ? { url: pageUrl } : {}), ...query,
  })}`, { headers: auth ? { Authorization: auth } : {} });
const html = (text) => ({ raw: new Response(text, { status: 200, headers: { "content-type": "text/html" } }) });
const BUILT = [
  "https://kick.com/api/v2/clips/clip_01ABC", "https://kick.com/api/v2/clips/01ABC", "https://kick.com/api/v1/clips/clip_01ABC",
  "https://kick.com/clips/clip_01ABC", "https://kick.com/clips/01ABC",
];

test("kick-proxy takes the secret only in an Authorization header", async () => {
  const cases = {
    queryToken: kickProxyReq(null, { auth: null, query: { token: SECRET } }),
    noHeader: kickProxyReq(null, { auth: null }),
    wrongSecret: kickProxyReq(null, { auth: "Bearer nope" }),
    notBearer: kickProxyReq(null, { auth: SECRET }),
  };
  for (const [name, req] of Object.entries(cases)) {
    const proxy = loadKickProxy();
    const res = await proxy.exports.GET(req);
    assert.equal(res.status, 401, name);
    assert.deepEqual(await res.json(), { ok: false, error: "Unauthorized" });
    assert.equal(proxy.requests.length, 0, `${name} led to a fetch`);
  }
});

test("kick-proxy refuses a clip id that is not a plain id, without fetching anything", async () => {
  for (const clipId of ["../../x", "a/b", "a?b=1", "a#b", "a%2fb", ""]) {
    const proxy = loadKickProxy();
    const res = await proxy.exports.GET(kickProxyReq(null, { clipId }));
    assert.equal(res.status, 400, clipId);
    assert.equal(proxy.requests.length, 0, `${clipId} led to a fetch`);
  }
});

test("kick-proxy fetches the links it builds first, and the page link last without following redirects", async () => {
  const pageUrl = "https://kick.com/streamer/clips/clip_01ABC";
  const proxy = loadKickProxy([
    { status: 404 }, { status: 404 }, { status: 404 }, { status: 404 }, { status: 404 },
    { raw: new Response(null, { status: 302, headers: { location: "https://evil.example/" } }) },
  ]);
  const res = await proxy.exports.GET(kickProxyReq(pageUrl));
  assert.equal(res.status, 502);
  assert.deepEqual(proxy.requests.map((r) => r.url), [...BUILT, pageUrl]);
  assert.equal(proxy.requests[5].options.redirect, "manual");
  assert.equal(proxy.pendingNetwork.length, 0, "the redirect was not followed");
});

test("kick-proxy refuses a page that is not on kick.com without fetching anything", async () => {
  for (const pageUrl of ["https://www.youtube.com/watch?v=1", "https://evil.example/kick.com/clips/1",
    "https://kick.com.evil.example/clips/1", "file:///etc/passwd", "not a url"]) {
    const proxy = loadKickProxy();
    const res = await proxy.exports.GET(kickProxyReq(pageUrl));
    assert.equal(res.status, 400, pageUrl);
    assert.equal(proxy.requests.length, 0, `${pageUrl} led to a fetch`);
  }
});

test("kick-proxy skips links off Kick's CDN and returns the first one on it", async () => {
  const page = `<meta property="og:video" content="https://evil.example/a.mp4">
    <a href="https://media.evil.example/b.mp4">x</a> <a href="https://clips.kick.com/c/clip.mp4">y</a>`;
  const proxy = loadKickProxy([
    { body: { clip_url: "https://www.youtube.com/v.mp4" } }, // API v2 (clip_ id)
    { body: { clip_url: "https://evil.example/v.mp4" } },    // API v2 (bare id)
    { status: 404 },                                          // API v1
    html(page),                                               // the clip page it builds
  ]);
  const res = await proxy.exports.GET(kickProxyReq("https://kick.com/streamer/clips/clip_01ABC"));
  const body = await res.json();
  assert.equal(res.status, 200);
  assert.equal(body.clip_url, "https://clips.kick.com/c/clip.mp4");
  assert.equal(proxy.requests[3].url, "https://kick.com/clips/clip_01ABC");
});

test("kick-proxy never returns a link off Kick's CDN, even when that is all it finds", async () => {
  const proxy = loadKickProxy([
    { body: { clip_url: "https://www.youtube.com/v.mp4" } },
    { body: { data: { clip_url: "http://clips.kick.com/v.mp4" } } },
    { body: { clip: { video_url: "https://evil.example/v.mp4" } } },
    html(`<script>{"clip_url":"https://youtu.be/x.mp4"}</script>`),
    { status: 404 },
    { status: 404 },
  ]);
  const res = await proxy.exports.GET(kickProxyReq("https://kick.com/streamer/clips/clip_01ABC"));
  assert.equal(res.status, 502);
  assert.equal((await res.json()).ok, false);
  assert.ok(proxy.requests.every((r) => new URL(r.url).hostname === "kick.com"), "only kick.com was fetched");
});

test("kick-video-proxy streams a validly signed link", async () => {
  const link = new URL(signing().signKickVideoProxyUrl(SITE, CDN_MP4));
  const proxy = loadProxy([{ raw: new Response("video-bytes", { status: 200, headers: { "content-type": "video/mp4" } }) }]);
  const res = await proxy.exports.GET(proxyRequest(link.searchParams));
  assert.equal(res.status, 200);
  assert.equal(proxy.requests[0].url, CDN_MP4);
});

test("kick-video-proxy always answers with a video download, whatever type the CDN sends", async () => {
  const links = { [CDN_MP4]: "video/mp4", "https://clips.kick.com/a/noextension": "video/mp4",
    "https://clips.kick.com/a/playlist.m3u8?x=1": "application/vnd.apple.mpegurl", "https://clips.kick.com/a/0.ts": "video/mp2t" };
  for (const [cdn, served] of Object.entries(links)) {
    const link = new URL(signing().signKickVideoProxyUrl(SITE, cdn));
    for (const sent of ["text/html", "image/svg+xml", "binary/octet-stream", "video/webm"]) {
      const proxy = loadProxy([{ raw: new Response("x", { headers: { "content-type": sent } }) }]);
      const res = await proxy.exports.GET(proxyRequest(link.searchParams));
      assert.equal(res.headers.get("content-type"), served, `${cdn} ${sent}`);
      assert.equal(res.headers.get("x-content-type-options"), "nosniff");
      assert.equal(res.headers.get("content-disposition"), "attachment");
    }
  }
});

test("kick-proxy answers in JSON that is never read as another type, and is not cached", async () => {
  const proxy = loadKickProxy();
  const res = await proxy.exports.GET(kickProxyReq(null, { auth: null }));
  assert.match(res.headers.get("content-type"), /^application\/json/);
  assert.equal(res.headers.get("x-content-type-options"), "nosniff");
  assert.equal(res.headers.get("cache-control"), "no-store");
});

test("kick-video-proxy follows a redirect only within Kick's CDN", async () => {
  const link = new URL(signing().signKickVideoProxyUrl(SITE, CDN_MP4));
  const redirect = (location) => ({ raw: new Response(null, { status: 302, headers: { location } }) });
  const inside = loadProxy([redirect("/moved.mp4"), { raw: new Response("ok", { headers: { "content-type": "video/mp4" } }) }]);
  assert.equal((await inside.exports.GET(proxyRequest(link.searchParams))).status, 200);
  assert.deepEqual(inside.requests.map((r) => r.url), [CDN_MP4, "https://clips.kick.com/moved.mp4"]);
  assert.ok(inside.requests.every((r) => r.options.redirect === "manual"));

  const outside = loadProxy([redirect("https://other.example/x.mp4")]);
  assert.equal((await outside.exports.GET(proxyRequest(link.searchParams))).status, 502);
  assert.equal(outside.requests.length, 1);
});

test("kick-video-proxy rejects the raw token, a swapped url, and an expired link", async () => {
  const { signKickVideoProxyUrl } = signing();
  const cases = {
    rawToken: new URLSearchParams({ token: SECRET, url: CDN_MP4 }),
    swappedUrl: (() => {
      const p = new URL(signKickVideoProxyUrl(SITE, CDN_MP4)).searchParams;
      p.set("url", "https://evil.example/anything");
      return p;
    })(),
    expired: new URL(signKickVideoProxyUrl(SITE, CDN_MP4, -60)).searchParams,
    noSignature: new URLSearchParams({ url: CDN_MP4 }),
  };
  for (const [name, params] of Object.entries(cases)) {
    const proxy = loadProxy();
    const res = await proxy.exports.GET(proxyRequest(params));
    assert.equal(res.status, 403, name);
    assert.equal(proxy.requests.length, 0, `${name} reached the CDN`);
  }
});

test("import-clip.yml never pastes inputs, step outputs or secrets into run scripts", () => {
  const yml = fs.readFileSync(path.join(root, ".github/workflows/import-clip.yml"), "utf8");
  assert.ok(!/echo\s+"?direct_url=/.test(yml), "workflow echoes direct_url");
  const lines = yml.split(/\r?\n/);
  for (const [i, line] of lines.entries()) {
    if (!line.includes("${{") || line.trim().startsWith("#")) continue;
    assert.match(line, /^\s+[A-Z_]+: \$\{\{ [A-Za-z_.]+ \}\}\s*$/, `line ${i + 1} uses an expression outside env: ${line.trim()}`);
  }
});
