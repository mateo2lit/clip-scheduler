// Run: node --test scripts/test-ai-guard.mjs
// Every /api/ai/* route asks Claude only for someone on a running plan or trial, with input cut to
// a sane size, and up to a daily number of uses per person.
import test from "node:test";
import assert from "node:assert/strict";
import * as input from "../src/lib/aiInput.ts";
import { loadModule, loadTs, fakeDb, nextServer, teamAuthAs } from "./harness.mjs";

const CTX = { userId: "user-1", teamId: "team-1", role: "member" };
const MISSING = { data: null, error: { code: "PGRST202", message: "Could not find the function" } };

/** A server: one database and one loaded guard, so its in-memory counts live across requests. */
function server({ status = "active", rpc = () => MISSING } = {}) {
  const db = fakeDb({ teams: () => ({ data: status === null ? null : { plan_status: status }, error: null }) });
  const rpcCalls = [];
  db.rpc = async (name, args) => { rpcCalls.push({ name, ...args }); return rpc(args); };
  const guard = loadModule("src/lib/aiGuard.ts", {
    "next/server": nextServer, "@/lib/supabaseAdmin": { supabaseAdmin: db },
    "@/lib/teamAuth": teamAuthAs(CTX), "@/lib/aiInput": input,
  }).exports;
  const prompts = [];
  // The caption and hashtag tools ask for an answer that says whether there was enough to go on.
  let reply = JSON.stringify({ what_i_see: "", enough_evidence: true, question: "",
    captions: [{ angle: "a", text: "Big win." }], hashtags: [{ tag: "win", reason: "" }] });
  const Anthropic = class { messages = { create: async (p) => { prompts.push(p); return { stop_reason: "end_turn", content: [{ type: "text", text: reply }] }; } }; };
  const mocks = { "next/server": nextServer, "@anthropic-ai/sdk": { __esModule: true, default: Anthropic },
    "@/lib/aiGuard": guard, "@/lib/supabaseAdmin": { supabaseAdmin: db } };
  const call = async (route, body, headers = {}) => {
    const { POST } = loadTs(`src/app/api/ai/${route}/route.ts`, { mocks, env: { ANTHROPIC_API_KEY: "k" } });
    const res = await POST(new Request(`https://x/api/ai/${route}`, {
      method: "POST", headers, body: typeof body === "string" ? body : JSON.stringify(body) }));
    return { status: res.status, body: await res.json() };
  };
  return { call, prompts, rpcCalls, limits: guard.AI_DAILY_LIMITS, setReply: (r) => { reply = r; } };
}

const POST = { platform: "youtube", title: "Clip", views: 10, likes: 1, comments: 0, postedAt: "2026-12-01T10:00:00Z" };
const TOTALS = { views: 10, likes: 1, comments: 0 };
const BODIES = {
  caption: { title: "Big win" }, suggest: { title: "Big win" }, score: { title: "Big win" },
  insights: { metrics: [POST], totals: TOTALS, prevTotals: TOTALS, range: "1w" },
};

test("without a running plan or trial every AI route answers 402 and Claude is not asked", async () => {
  for (const status of ["past_due", "canceled", "inactive", null]) {
    for (const [route, body] of Object.entries(BODIES)) {
      const s = server({ status });
      const res = await s.call(route, body);
      assert.equal(res.status, 402, `${route} ${status}`);
      assert.match(res.body.error, /need an active plan or trial/);
      assert.equal(s.prompts.length, 0);
    }
  }
});

test("on a plan or trial every AI route answers", async () => {
  for (const status of ["active", "trialing"]) {
    for (const [route, body] of Object.entries(BODIES)) {
      const s = server({ status });
      const res = await s.call(route, body);
      assert.equal(res.status, 200, `${route}: ${JSON.stringify(res.body)}`);
      assert.equal(res.body.ok, true);
      assert.equal(s.prompts.length, 1);
      assert.ok(s.prompts[0].max_tokens <= 8000, "answers have a length limit too");
    }
  }
});

test("long input is cut, not refused, before it reaches Claude", async () => {
  const long = "x".repeat(20_000);
  const list = Array(500).fill("y".repeat(300));
  const bodies = {
    caption: { title: long, description: long, platforms: list, filename: long, existingHashtags: list, note: long, tone: long },
    suggest: { title: long, description: long, platforms: list, filename: long, existingHashtags: list, note: long },
    score: { title: long, description: long, platform: long, hashtags: list, scheduledTime: long },
    insights: { metrics: Array(3000).fill({ ...POST, title: long, platform: long }), totals: TOTALS, prevTotals: TOTALS, range: long },
  };
  for (const [route, body] of Object.entries(bodies)) {
    if (route === "insights") body.metrics = body.metrics.slice(0, 10); // stay under the size limit
    const s = server();
    const res = await s.call(route, body);
    assert.equal(res.status, 200, route);
    const { content } = s.prompts[0].messages[0];
    const length = typeof content === "string" ? content.length : content.reduce((sum, part) => sum + part.text.length, 0);
    assert.ok(length < 20_000, `${route}: ${length}`);
  }
});

test("a request over the size limit is refused; only the tools that get stills accept a larger one", async () => {
  const half = "x".repeat(input.MAX_AI_BODY_BYTES);
  for (const route of ["score", "insights"]) {
    const s = server();
    const res = await s.call(route, { ...BODIES[route], extra: half });
    assert.equal(res.status, 413, route);
    assert.match(res.body.error, /too much to send at once/);
    assert.equal(s.prompts.length, 0);
  }
  for (const route of ["caption", "suggest"]) {
    const s = server();
    assert.equal((await s.call(route, { ...BODIES[route], extra: half })).status, 200, route);
    const res = await s.call(route, { ...BODIES[route], extra: "x".repeat(input.MAX_AI_STILLS_BODY_BYTES) });
    assert.equal(res.status, 413, route);
    assert.equal(s.prompts.length, 1);
  }
  const s = server();
  const declared = await s.call("score", BODIES.score, { "content-length": String(input.MAX_AI_BODY_BYTES + 1) });
  assert.equal(declared.status, 413, "refused from the header, before reading");
});

test("values of the wrong type don't break a route", async () => {
  const s = server();
  const nothing = await s.call("caption", { title: { a: 1 }, note: ["x"], frames: "x", platforms: 3 });
  assert.equal(nothing.body.needsContext, true, "nothing usable to write about");
  assert.equal((await s.call("suggest", { title: 5, platforms: "youtube", existingHashtags: { a: 1 } })).status, 200);
  assert.equal((await s.call("score", { title: "a", hashtags: "x", scheduledTime: "never" })).status, 200);
  assert.equal((await s.call("insights", { metrics: [null, 3, { views: "a" }], totals: null })).status, 200);
  for (const bad of ["", "[]", "null", "{"]) assert.equal((await s.call("caption", bad)).status, 400, bad);
});

test("the daily limit is per person and per tool, and says when it starts over", async () => {
  const s = server();
  for (let i = 0; i < s.limits.caption; i++) assert.equal((await s.call("caption", BODIES.caption)).status, 200);
  const over = await s.call("caption", BODIES.caption);
  assert.equal(over.status, 429);
  assert.match(over.body.error, /today's limit of 100 AI captions\. It starts over at midnight UTC/);
  assert.equal(s.prompts.length, s.limits.caption);
  assert.equal((await s.call("suggest", BODIES.suggest)).status, 200, "other tools still work");
});

test("a request with nothing to work on doesn't use up the limit", async () => {
  const s = server();
  for (const route of ["caption", "suggest"]) {
    const res = await s.call(route, { title: "clip 0412", filename: "clip_0412.mp4" });
    assert.deepEqual([res.status, res.body.ok, res.body.needsContext], [200, false, true], route);
  }
  await s.call("insights", { metrics: [] });
  assert.equal(s.rpcCalls.length, 0);
});

test("the count comes from the database when the migration is applied", async () => {
  const s = server({ rpc: () => ({ data: 101, error: null }) });
  assert.equal((await s.call("caption", BODIES.caption)).status, 429);
  assert.deepEqual(s.rpcCalls, [{ name: "ai_usage_hit", p_user_id: "user-1", p_action: "caption" }]);
});

test("without the migration the tools work, and the missing function isn't asked for every time", async () => {
  const s = server();
  for (let i = 0; i < 3; i++) assert.equal((await s.call("score", BODIES.score)).status, 200);
  assert.equal(s.rpcCalls.length, 1);
});

test("a database error doesn't switch the tools off", async () => {
  const s = server({ rpc: () => { throw new Error("network"); } });
  assert.equal((await s.call("score", BODIES.score)).status, 200);
});

// ── What AI Insights tells Claude ───────────────────────────────────────────

const promptFor = async (body) => { const s = server(); await s.call("insights", body); return s.prompts[0].messages[0].content; };
const post = (title, views, postedAt = "2026-12-03T18:00:00Z", platform = "youtube") => ({ title, platform, views, likes: 0, comments: 0, postedAt });

test("insights: top posts are the best ones, not the newest", async () => {
  const metrics = [...Array(12)].map((_, i) => post(`new ${i}`, 1)).concat(post("old hit", 9000));
  const prompt = await promptFor({ metrics, totals: { views: 9012, likes: 0, comments: 0 }, range: "1m" });
  const top = prompt.split("Top performing posts")[1];
  assert.ok(top.indexOf("old hit") !== -1 && top.indexOf("old hit") < top.indexOf("new 0"));
  assert.match(prompt, /Total posts: 13/);
});

test("insights: a partial list is called partial", async () => {
  const metrics = [post("a", 5), post("b", 5)];
  const prompt = await promptFor({ metrics, totals: { views: 900, likes: 0, comments: 0 } });
  assert.match(prompt, /Posts described below: 2, not all of them\. The totals cover every post/);
  assert.doesNotMatch(prompt, /Total posts/);
});

test("insights: every post counts, up to 500", async () => {
  const metrics = Array.from({ length: 500 }, (_, i) => post(`p${i}`, 1));
  assert.match(await promptFor({ metrics, totals: { views: 500, likes: 0, comments: 0 } }), /Total posts: 500/);
});

test("insights: views a platform doesn't report are not shown as 0 or counted in the rate", async () => {
  const metrics = [{ ...post("fb", null, undefined, "facebook"), likes: 50 }, { ...post("yt", 100), likes: 10 }];
  const prompt = await promptFor({ metrics, totals: { views: 100, likes: 60, comments: 0 } });
  assert.match(prompt, /"fb" on facebook: views not reported, 50 likes/);
  assert.match(prompt, /facebook: 1 posts, views not reported, 50 likes/);
  assert.match(prompt, /Engagement rate: 10\.00%/);
  assert.match(await promptFor({ metrics: metrics.slice(0, 1), totals: { views: 0, likes: 50, comments: 0 } }), /Engagement rate: not available/);
});

test("insights: timing advice only with a time zone and enough posts, in that zone", async () => {
  const metrics = [1, 8, 15].map((d) => post(`p${d}`, 30, `2026-12-${String(d).padStart(2, "0")}T02:00:00Z`));
  const totals = { views: 90, likes: 0, comments: 0 };
  const without = await promptFor({ metrics, totals });
  assert.match(without, /Do not give posting-time advice/);
  assert.doesNotMatch(without, /timing recommendations/);
  const withZone = await promptFor({ metrics, totals, timeZone: "America/New_York" });
  assert.match(withZone, /Monday: 3 posts, 30 views/); // Tuesday 02:00 UTC is Monday evening there
  assert.match(withZone, /9 PM: 3 posts/);
  assert.match(withZone, /timing recommendations based only on/);
  assert.match(await promptFor({ metrics, totals, timeZone: "Not/AZone" }), /Do not give posting-time advice/);
  assert.match(await promptFor({ metrics: metrics.slice(0, 2), totals, timeZone: "UTC" }), /Do not give posting-time advice/);
});

test("insights: an answer that can't be read is an error, not praise", async () => {
  const s = server();
  s.setReply("sorry, no JSON");
  const res = await s.call("insights", BODIES.insights);
  assert.equal(res.status, 500);
  assert.equal(res.body.ok, false);
});
