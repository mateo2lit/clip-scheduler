// Run: node --test scripts/test-unknown-numbers-display.mjs
// A number a platform doesn't share reads "--" on the analytics page and in the PDF. It is never
// "null" or 0, it doesn't pull an average down, and it doesn't push a post out of the ranking.
import test from "node:test";
import assert from "node:assert/strict";
import { loadTs } from "./harness.mjs";

// ── A very small renderer: enough of React to run these components and read what they show ──

let hooks = null;
const react = Object.fromEntries(["useState", "useMemo", "useCallback", "useRef", "useEffect"].map((h) => [h, (...a) => hooks[h](...a)]));
const element = (type, props) => ({ type, props });
const jsxRuntime = { jsx: element, jsxs: element, Fragment: "fragment" };
const tags = (prefix) => new Proxy({ __esModule: true }, { get: (t, name) => t[name] ?? `${prefix}${String(name)}` });

function hookSet(slots, effects, changed) {
  let next = 0;
  const useState = (init) => {
    const k = next++;
    if (!(k in slots)) slots[k] = typeof init === "function" ? init() : init;
    return [slots[k], (v) => {
      const value = typeof v === "function" ? v(slots[k]) : v;
      if (!Object.is(value, slots[k])) { slots[k] = value; changed(); }
    }];
  };
  return {
    useState, useMemo: (f) => f(), useCallback: (f) => f, useRef: (v) => useState({ current: v })[0],
    useEffect(run, deps) {
      const k = next++;
      const before = slots[k];
      if (before && deps?.every((d, i) => Object.is(d, before[i]))) return;
      slots[k] = deps ?? [];
      effects.push(run);
    },
  };
}

/** Runs the component until it stops changing, then expands it into plain tags. */
async function render(Component, props = {}) {
  const slots = [];
  let again = true;
  let tree;
  for (let i = 0; again && i < 30; i++) {
    again = false;
    const effects = [];
    hooks = hookSet(slots, effects, () => { again = true; });
    tree = expand(Component(props));
    effects.forEach((run) => run());
    await new Promise((r) => setTimeout(r, 5));
  }
  return tree;
}
function expand(node) {
  if (Array.isArray(node)) return node.map(expand);
  if (!node || typeof node !== "object") return node;
  if (typeof node.type === "function") {
    const outer = hooks;
    hooks = hookSet([], [], () => {});
    const out = expand(node.type(node.props));
    hooks = outer;
    return out;
  }
  return { type: node.type, props: { ...node.props, children: expand(node.props.children) } };
}
function all(node, match, found = []) {
  if (Array.isArray(node)) node.forEach((n) => all(n, match, found));
  else if (node && typeof node === "object") {
    if (match(node)) found.push(node);
    all(node.props.children, match, found);
  }
  return found;
}
const text = (node) => (Array.isArray(node) ? node.map(text).join("") : node && typeof node === "object" ? text(node.props.children) : node === true || node === false || node == null ? "" : String(node));
const dataOf = (tree, type) => JSON.parse(JSON.stringify(all(tree, (n) => n.type === type)[0].props.data));

const mocks = { react, "react/jsx-runtime": jsxRuntime, recharts: tags("recharts."), "@phosphor-icons/react/dist/ssr": tags("icon.") };
const load = (name, more = {}, options = {}) => loadTs(`src/components/analytics/${name}.tsx`, { mocks: { ...mocks, ...more }, ...options }).default;

const post = (videoId, views, likes, comments, more = {}) => ({ videoId, platform: "instagram", title: `${videoId} #tag`, views, likes, comments, postedAt: "2026-12-01T12:00:00Z", ...more });
/** Many views, but the owner hides the likes. */
const hidden = post("hidden", 9000, null, 4);
const shown = post("shown", 100, 10, 0);

test("Top posts: unknown reads --, and a post is ranked by the numbers that are known", async () => {
  const TopPosts = load("TopPosts");
  const rows = (tree) => all(tree, (n) => n.type === "p").map(text);
  const tree = await render(TopPosts, { metrics: [shown, hidden, post("empty", null, null, null)] });
  const cells = rows(tree);
  const titles = cells.filter((c) => c.endsWith("#tag"));
  assert.deepEqual(titles, ["hidden #tag", "shown #tag", "empty #tag"]);
  const after = cells.slice(cells.indexOf("hidden #tag") + 1);
  assert.deepEqual(after.slice(0, 4), ["9K", "--", "4", "--"]);
  assert.doesNotMatch(text(tree), /null|NaN/);
});

test("Top posts: every column sorts both ways, with unknown numbers always last", async () => {
  const TopPosts = load("TopPosts");
  const day = (n) => ({ postedAt: `2026-12-0${n}T12:00:00Z` });
  const unknownIn = {
    views: [post("x", null, 1, 1), post("zero", 0, 1, 1), post("top", 9, 1, 1)],
    likes: [post("x", 1, null, 1), post("zero", 1, 0, 1), post("top", 1, 9, 1)],
    comments: [post("x", 1, 1, null), post("zero", 1, 1, 0), post("top", 1, 1, 9)],
    rate: [post("x", 100, null, 0), post("zero", 100, 0, 0), post("top", 100, 50, 0)],
    engagement: [post("x", null, null, null), post("zero", 0, 0, 0), post("top", 9, 9, 9)],
    date: [post("top", 1, 1, 1, day(3)), post("zero", 1, 1, 1, day(1)), post("x", 1, 1, 1, day(2))],
  };
  const original = react.useState;
  for (const [sortBy, metrics] of Object.entries(unknownIn)) {
    for (const ascending of [false, true]) {
      let call = 0;
      react.useState = () => [[sortBy, ascending, false][call++], () => {}];
      const tree = await render(TopPosts, { metrics });
      react.useState = original;
      const order = all(tree, (n) => n.type === "p").map(text).filter((t) => t.endsWith("#tag")).map((t) => t.split(" ")[0]);
      const expected = sortBy === "date" ? ["top", "x", "zero"] : ["top", "zero", "x"];
      if (ascending) expected.splice(0, 3, ...(sortBy === "date" ? ["zero", "x", "top"] : ["zero", "top", "x"]));
      assert.deepEqual(order, expected, `${sortBy} ${ascending ? "low to high" : "high to low"}`);
    }
  }
});

test("Platform breakdown: unknown likes stay unknown in the total, the bar and the tooltip", async () => {
  const tree = await render(load("PlatformBreakdown"), { metrics: [post("h", 9000, null, null), { ...shown, platform: "youtube" }, { ...post("h2", 1, null, 2), platform: "youtube" }] });
  const data = dataOf(tree, "recharts.BarChart");
  assert.deepEqual(data.map((d) => [d.platform, d.likes, d.engagement]), [["youtube", 10, 12], ["instagram", null, null]]);
  const tip = all(tree, (n) => n.type === "recharts.Tooltip")[0].props.content;
  assert.match(text(expand(element(tip.type, { active: true, payload: [{ payload: data[1] }] }))), /Likes--/);
});

test("Content mix: hidden likes don't lower a platform's average, and only known averages can win", async () => {
  const ContentTypeChart = load("ContentTypeChart");
  const tree = await render(ContentTypeChart, { metrics: [shown, hidden, { ...hidden, platform: "youtube" }] });
  assert.deepEqual(dataOf(tree, "recharts.Pie").map((d) => [d.platform, d.posts, d.avgEngagement]), [["instagram", 2, 110], ["youtube", 1, null]]);
  assert.match(text(tree), /avg --/);
  assert.match(text(tree), /Instagram has your highest avg/);
  assert.doesNotMatch(text(await render(ContentTypeChart, { metrics: [hidden, { ...hidden, platform: "youtube" }] })), /highest avg/);
});

test("Hashtags: averages use only posts whose numbers are known", async () => {
  const tag = (m, name) => ({ ...m, hashtags: [name] });
  const tree = await render(load("HashtagPerformance"), { metrics: [tag(hidden, "#b"), tag(shown, "#a"), tag(hidden, "#a")] });
  assert.match(text(tree), /1#aavg 1102x used2#bavg --1x used/);
});

test("Trend chart: a day without known likes is a gap, not a drop to 0", async () => {
  const tree = await render(load("EngagementChart"), { range: "1m", metrics: [hidden, { ...shown, postedAt: "2026-12-03T12:00:00Z" }, post("fb", null, 3, null, { postedAt: "2026-12-05T12:00:00Z" })] });
  assert.deepEqual(dataOf(tree, "recharts.AreaChart").map((d) => [d.views, d.likes, d.comments]), [[9000, null, 4], [100, 10, 0], [null, 3, null]]);
  const areas = all(tree, (n) => n.type === "recharts.Area");
  assert.ok(areas.length > 0 && areas.every((a) => a.props.connectNulls === true));
  const tip = all(tree, (n) => n.type === "recharts.Tooltip")[0].props.content;
  assert.match(text(expand(element(tip.type, { active: true, label: "d", payload: [{ dataKey: "likes", name: "Likes", value: null }] }))), /Likes:--/);
});

test("PDF: unknown totals and cells print --", async () => {
  const printed = [];
  class FakePdf {
    constructor() {
      return new Proxy(this, { get: (_, name) => (name === "then" ? undefined
        : name === "internal" ? { pageSize: { getWidth: () => 210, getHeight: () => 297 } }
        : name === "text" ? (t) => printed.push(String(t))
        : name === "splitTextToSize" ? (t) => [t]
        : () => {}) });
    }
  }
  const ExportReport = load("ExportReport", { jspdf: { __esModule: true, default: FakePdf } });
  const tree = await render(ExportReport, { metrics: [post("small", 100, null, null), hidden].map((m) => ({ ...m, comments: null })), range: "1w", platform: "all", warnings: [], notes: [] });
  await all(tree, (n) => n.type === "button")[0].props.onClick();
  const after = (label, n = 1) => printed.slice(printed.indexOf(label) + 1, printed.indexOf(label) + 1 + n);
  assert.deepEqual(after("Total Likes"), ["--"]);
  assert.deepEqual(after("Total Comments"), ["--"]);
  assert.deepEqual(after("Engagement Rate"), ["--"]);
  assert.deepEqual(after("Comments", 5), ["Instagram", "2", "9.1K", "--", "--"]);
  assert.deepEqual(after("Date", 5), ["1", "hidden #tag", "Instagram", "9K", "--"]);
  assert.ok(printed.includes('"--" means the platform does not report that number. The engagement rate leaves those posts out.'));
  assert.ok(!printed.some((t) => /null|NaN/.test(t) || t === "0"));
});

test("AI insights: posts are sent best first by the numbers that are known", async () => {
  const sent = [];
  const fetch = async (_url, { body }) => (sent.push(JSON.parse(body)), Response.json({ ok: true, insights: ["x"] }));
  await render(load("AiInsights", {}, { fetch }), { metrics: [post("empty", null, null, null), shown, hidden], totals: {}, prevTotals: {}, range: "1w", authToken: "t" });
  assert.deepEqual(sent[0].metrics.map((m) => [m.title, m.likes]), [["hidden #tag", null], ["shown #tag", 10], ["empty #tag", null]]);
});

test("the analytics page: the Likes and Comments cards read -- when no post reports them", async () => {
  const cards = async (metrics) => {
    const answer = async () => Response.json({ ok: true, metrics, errors: [], coverage: [] });
    const component = (name) => ({ __esModule: true, default: name });
    const Page = loadTs("src/app/analytics/page.tsx", {
      fetch: answer,
      mocks: {
        ...mocks,
        "next/dynamic": { __esModule: true, default: () => "chart" },
        "@/app/login/supabaseClient": { supabase: { auth: { getSession: async () => ({ data: { session: { access_token: "t", user: {} } } }) } } },
        "@/components/AppNav": { AppNav: "nav" },
        ...Object.fromEntries(["BestTimeHeatmap", "TopPosts", "AiInsights", "HashtagPerformance", "ExportReport"].map((n) => [`@/components/analytics/${n}`, component(n)])),
      },
    }).default;
    const shownText = text(await render(Page));
    return [/Likes(--|[\d.K]+)/.exec(shownText)?.[1], /Comments(--|[\d.K]+)/.exec(shownText)?.[1]];
  };
  const now = { postedAt: new Date().toISOString() };
  assert.deepEqual(await cards([post("a", 50, null, null, now)]), ["--", "--"]);
  assert.deepEqual(await cards([post("a", 50, null, null, now), post("b", 50, 7, 0, now)]), ["7", "0"]);
  assert.deepEqual(await cards([]), ["0", "0"], "no posts is a real 0");
});
