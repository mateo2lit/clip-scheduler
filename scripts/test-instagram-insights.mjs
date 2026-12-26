// Run: node --test scripts/test-instagram-insights.mjs
// Meta removed the Instagram "plays" metric from every API version on 2025-04-21; "views" replaced
// it. A metric the media type doesn't support (likes on a Story, say) fails the whole insights call,
// so one bad metric must not blank out the others. Loads the real fetcher with mocked network.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import * as platformVersions from "../src/lib/platformVersions.ts";
import * as batches from "../src/lib/settleInBatches.ts";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

/** `respond(url)` answers each request: { status, body }. */
function loadFetchers(respond) {
  const relative = "src/lib/metricsFetchers.ts";
  const compiled = ts.transpileModule(fs.readFileSync(path.join(root, relative), "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 }, fileName: relative,
  }).outputText;
  const requests = [];
  const exports = {};
  const context = vm.createContext({
    exports, URL, URLSearchParams, Response, Promise, JSON, Math, Date, Object, Array, String, Number, Error,
    console: { error() {}, warn() {}, log() {} },
    async fetch(url) {
      const u = new URL(String(url));
      requests.push(u);
      const r = respond(u);
      if (!r) throw new Error(`Unmocked network call blocked: ${url}`);
      return Response.json(r.body ?? {}, { status: r.status ?? 200 });
    },
    require(specifier) {
      if (specifier === "@/lib/platformVersions") return platformVersions;
      if (specifier === "@/lib/youtube") return {};
      if (specifier === "@/lib/settleInBatches") return batches;
      throw new Error(`Unmocked import blocked: ${specifier}`);
    },
  });
  new vm.Script(compiled, { filename: relative }).runInContext(context, { timeout: 30000 });
  return { exports, requests };
}

const post = { id: "row-1", title: "Clip", platform_post_id: "https://www.instagram.com/reel/abc/", platform_media_id: "1789", posted_at: "2026-12-01T00:00:00Z" };
const metricsOf = (u) => u.searchParams.get("metric")?.split(",") ?? [];
const isInsights = (u) => u.pathname.endsWith("/1789/insights");
const insight = (name, value) => ({ name, period: "lifetime", values: [{ value }] });
const unsupported = (metric) => ({ status: 400, body: { error: { message: `(#100) The Media Insights API does not support the ${metric} metric for this media product type.`, code: 100 } } });

test("asks for views (not the removed plays metric) and maps it to views", async () => {
  const { exports, requests } = loadFetchers((u) => {
    if (isInsights(u)) return { body: { data: [insight("views", 5400), insight("likes", 310), insight("comments", 12)] } };
  });
  const { metrics, error } = await exports.fetchInstagramMetrics([post], "tok");
  assert.equal(error, undefined);
  assert.deepEqual(JSON.parse(JSON.stringify(metrics[0])), {
    videoId: "1789", platform: "instagram", title: "Clip", views: 5400, likes: 310, comments: 12, postedAt: "2026-12-01T00:00:00Z",
  });
  const asked = metricsOf(requests[0]);
  assert.ok(asked.includes("views"));
  assert.ok(!asked.includes("plays"), "plays was removed from every API version");
  assert.equal(requests[0].host, "graph.instagram.com");
  assert.equal(requests[0].pathname, `/${platformVersions.INSTAGRAM_GRAPH.version}/1789/insights`);
  assert.equal(requests.length, 1);
});

test("a metric the media type rejects degrades to zero for that number only", async () => {
  // A Story: likes/comments are not insights metrics for STORY, so the combined call fails.
  const { exports, requests } = loadFetchers((u) => {
    if (isInsights(u)) {
      const asked = metricsOf(u);
      if (asked.includes("likes")) return unsupported("likes");
      if (asked.join() === "views") return { body: { data: [insight("views", 880)] } };
    }
    if (u.pathname.endsWith("/1789")) return { body: { like_count: 0, comments_count: 0, id: "1789" } };
  });
  const { metrics, error } = await exports.fetchInstagramMetrics([post], "tok");
  assert.equal(error, undefined);
  assert.equal(metrics[0].views, 880, "views still shown");
  assert.equal(metrics[0].likes, 0);
  assert.equal(metrics[0].comments, 0);
  assert.ok(!requests.some((u) => metricsOf(u).includes("plays")));
});

test("when views itself is refused, likes and comments still come from the media fields", async () => {
  const { exports } = loadFetchers((u) => {
    if (isInsights(u)) return unsupported("views");
    if (u.pathname.endsWith("/1789")) {
      assert.equal(u.searchParams.get("fields"), "like_count,comments_count");
      return { body: { like_count: 41, comments_count: 3, id: "1789" } };
    }
  });
  const { metrics } = await exports.fetchInstagramMetrics([post], "tok");
  assert.equal(metrics[0].views, null, "unknown, not zero");
  assert.equal(metrics[0].likes, 41);
  assert.equal(metrics[0].comments, 3);
});

test("total_value-shaped insight values are read too", async () => {
  const { exports } = loadFetchers((u) => {
    if (isInsights(u)) return { body: { data: [{ name: "views", total_value: { value: 77 } }, insight("likes", 5), insight("comments", 1)] } };
  });
  const { metrics } = await exports.fetchInstagramMetrics([post], "tok");
  assert.equal(metrics[0].views, 77);
});

test("numbers missing from insights come from the listed counts, and hidden likes stay unknown", async () => {
  const viewsOnly = (u) => isInsights(u) && { body: { data: [insight("views", 90), { name: "likes", values: [{}] }] } };
  const read = async (lifetime_metrics, respond = viewsOnly) => {
    const { exports, requests } = loadFetchers(respond);
    const { metrics } = await exports.fetchInstagramMetrics([{ ...post, lifetime_metrics }], "tok");
    return { numbers: [metrics[0].views, metrics[0].likes, metrics[0].comments], requests: requests.length };
  };
  assert.deepEqual(await read({ like_count: 7, comments_count: 2 }), { numbers: [90, 7, 2], requests: 1 });
  assert.deepEqual(await read({ comments_count: 2 }), { numbers: [90, null, 2], requests: 1 });
  // Not listed: asked for once more, and unknown when that fails too.
  assert.deepEqual(await read(null, (u) => viewsOnly(u) || { body: { comments_count: 3 } }), { numbers: [90, null, 3], requests: 2 });
  assert.deepEqual(await read(null, (u) => viewsOnly(u) || { status: 500 }), { numbers: [90, null, null], requests: 2 });
});

test("nothing reachable at all leaves the post out, as before", async () => {
  const { exports } = loadFetchers(() => ({ status: 400, body: { error: { message: "Invalid OAuth access token", code: 190 } } }));
  const { metrics } = await exports.fetchInstagramMetrics([post], "tok");
  assert.equal(metrics.length, 0);
});

test("when the login has no insights permission, the other posts don't ask again", async () => {
  const { exports, requests } = loadFetchers((u) => {
    if (u.pathname.endsWith("/insights")) return { status: 400, body: { error: { message: "(#10) Application does not have permission for this action", code: 10 } } };
  });
  const listed = Array.from({ length: 30 }, (_, i) => ({ ...post, platform_media_id: `m${i}`, lifetime_metrics: { like_count: i, comments_count: 1 } }));
  const { metrics } = await exports.fetchInstagramMetrics(listed, "tok");
  assert.equal(metrics.length, 30);
  assert.equal(metrics[29].likes, 29);
  assert.equal(metrics[29].views, null);
  assert.equal(requests.length, 1);
});
