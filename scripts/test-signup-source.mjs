// Run: node --test scripts/test-signup-source.mjs
// Which ad or link a new customer came from: remembered in the browser, saved with a new workspace,
// counted on /admin/sources. Loads the real code against a fake browser and an in-memory database.
import test from "node:test";
import assert from "node:assert/strict";
import { callRoute, loadTs, nextServer } from "./harness.mjs";
import { fakeSupabase } from "./fakeSupabase.mjs";
import * as lib from "../src/lib/signupSource.ts";

const DAY = 24 * 60 * 60 * 1000;
const NOTHING = { ...lib.NO_SOURCE };
const plain = (v) => JSON.parse(JSON.stringify(v));

// ── Cleaning ─────────────────────────────────────────────────────────────────

test("tags are trimmed, lowercased, cut at 80 characters and stripped of anything unusual", () => {
  const clean = lib.cleanSignupSource({
    source: "  FaceBook ", medium: "Paid_Social", campaign: "Spring+Sale 1.0-b", content: `<img src=x onerror="alert(1)">`, term: "x".repeat(500),
  });
  assert.equal(clean.source, "facebook");
  assert.equal(clean.medium, "paid_social");
  assert.equal(clean.campaign, "spring+sale 1.0-b");
  assert.equal(clean.content, "img srcx onerroralert1");
  assert.equal(clean.term.length, 80);
});

test("hostile input never throws and never gets through", () => {
  for (const raw of [null, undefined, "facebook", 7, true, [], ["facebook"], {}, { source: { a: 1 } }, { source: ["x"] }, { source: "<>\u0000\u202e" }, { landing: "/pricing" }]) {
    assert.equal(lib.cleanSignupSource(raw), null, JSON.stringify(raw));
  }
  const clean = lib.cleanSignupSource({ source: "x", referrer: "evil.test/path?email=a@b.c", landing: "/p?token=1#secret", team_id: "t-other", extra: 1 });
  assert.deepEqual(clean, { ...NOTHING, source: "x", landing: "/p" });
  assert.equal(lib.cleanSignupSource({ source: "x", landing: "https://evil.test/" }).landing, null);
  assert.equal(lib.cleanSignupSource({ source: "x", landing: `/${"a".repeat(5000)}` }).landing.length, 120);
});

// ── One visit ────────────────────────────────────────────────────────────────

const visit = (url, referrer = "") => {
  const u = new URL(url, "https://clipdash.org");
  return lib.sourceOfVisit({ search: u.search, pathname: u.pathname, hostname: u.hostname, referrer });
};

test("a referrer is kept as a host name and the landing page as a path", () => {
  assert.deepEqual(visit("/pricing?email=a@b.test", "https://www.youtube.com/watch?v=private"), {
    tagged: false, source: { ...NOTHING, referrer: "www.youtube.com", landing: "/pricing" },
  });
});

test("our own site and the sign-in and payment sites are not referrers", () => {
  for (const r of ["", "not a url", "https://clipdash.org/blog", "https://www.clipdash.org/", "https://accounts.google.com/o/oauth2", "https://abc.supabase.co/auth", "https://checkout.stripe.com/c/pay"]) {
    assert.equal(visit("/", r).source, null, r);
  }
  assert.equal(lib.sourceOfVisit({ search: "", pathname: "/", hostname: "preview.test", referrer: "https://preview.test/x" }).source, null);
  assert.equal(visit("/", "https://notstripe.com/").source.referrer, "notstripe.com");
});

test("a click id gives the source without its value or a medium, and utm_source wins over it", () => {
  for (const [id, source] of [["fbclid", "facebook"], ["gclid", "google"], ["ttclid", "tiktok"]]) {
    const v = visit(`/?${id}=PERSON123`);
    assert.deepEqual(v, { tagged: true, source: { ...NOTHING, source, landing: "/" } });
    assert.doesNotMatch(JSON.stringify(v), /person123/i);
  }
  const both = visit("/?utm_source=newsletter&utm_medium=email&fbclid=PERSON123").source;
  assert.equal(both.source, "newsletter");
  assert.equal(both.medium, "email");
});

test("sign-in links and pages with a personal code are not a visit, and a nested address is not read", () => {
  assert.deepEqual(visit("/auth/callback?code=1&utm_source=x", "https://mail.google.com/"), { tagged: false, source: null });
  assert.deepEqual(visit("/data-deletion/abc123", "https://www.facebook.com/"), { tagged: false, source: null });
  assert.equal(visit("/login?redirect=%2Fupload%3Futm_source%3Dx").source, null);
  assert.equal(visit("/login?utm_source=x&redirect=%2Fupload").source.landing, "/login");
});

// ── The browser's memory ─────────────────────────────────────────────────────

/** Runs `fn` as if in a browser. `storage: "blocked"` throws on every use, as some private modes do. */
function browser({ storage = new Map() } = {}) {
  const blocked = storage === "blocked";
  const open = (url, referrer = "") => {
    const u = new URL(url, "https://clipdash.org");
    globalThis.window = {
      location: { search: u.search, pathname: u.pathname, hostname: u.hostname },
      document: { referrer },
      get localStorage() {
        if (blocked) throw new Error("SecurityError");
        return {
          getItem: (k) => k === "clipdash:analytics" ? "yes" : storage.get(k) ?? null,
          setItem: (k, v) => { storage.set(k, v); },
          removeItem: (k) => { storage.delete(k); },
        };
      },
    };
    lib.rememberSignupSource();
    return lib.readSignupSource();
  };
  return { open, storage };
}

test("a tagged link replaces what is remembered; nothing else does", (t) => {
  t.after(() => delete globalThis.window);
  const b = browser();
  assert.equal(b.open("/"), null);
  assert.equal(b.storage.size, 0);
  assert.equal(b.open("/", "https://www.reddit.com/r/x").referrer, "www.reddit.com");
  assert.equal(b.open("/", "https://t.co/abc").referrer, "www.reddit.com");
  assert.equal(b.open("/?utm_source=facebook&utm_campaign=a").campaign, "a");
  assert.equal(b.open("/pricing", "https://www.google.com/").source, "facebook");
  assert.equal(b.open("/").source, "facebook");
  const last = b.open("/?gclid=1");
  assert.equal(last.source, "google");
  assert.equal(last.campaign, null);
});

test("it is forgotten after 30 days, and a broken entry is ignored", (t) => {
  t.after(() => delete globalThis.window);
  const b = browser();
  b.open("/?utm_source=facebook");
  const [key, text] = [...b.storage][0];
  const savedAgo = (ms) => b.storage.set(key, JSON.stringify({ ...JSON.parse(text), saved_at: new Date(Date.now() - ms).toISOString() }));
  savedAgo(29 * DAY);
  assert.equal(b.open("/", "https://t.co/").source, "facebook");
  savedAgo(31 * DAY);
  assert.equal(b.open("/"), null);
  assert.equal(b.storage.size, 0);
  savedAgo(31 * DAY);
  assert.equal(b.open("/", "https://t.co/").referrer, "t.co");
  for (const bad of ["{", "null", "[]", `{"source":"x"}`, `{"source":"x","saved_at":"never"}`]) {
    b.storage.set(key, bad);
    assert.equal(b.open("/"), null, bad);
  }
});

test("blocked storage never throws", (t) => {
  t.after(() => delete globalThis.window);
  assert.equal(browser({ storage: "blocked" }).open("/?utm_source=facebook"), null);
  delete globalThis.window;
  lib.rememberSignupSource();
  assert.equal(lib.readSignupSource(), null);
});

// ── Saving with a new workspace ──────────────────────────────────────────────

const jwt = (sub) => `e30.${Buffer.from(JSON.stringify({ sub })).toString("base64url")}.${sub}`;
const SOURCE_COLUMNS = ["team_id", ...Object.keys(NOTHING), "created_at"];

/** `sources`: what an insert into signup_sources does instead of saving. */
function setup({ user = {}, member = false, sources } = {}) {
  const newbie = { id: "newbie", email: "newbie@example.test", email_confirmed_at: "2026-01-01", created_at: new Date().toISOString(), user_metadata: {}, ...user };
  const db = fakeSupabase({
    teams: member ? [{ id: "t1", owner_id: "newbie" }] : [],
    team_members: member ? [{ id: "m1", team_id: "t1", user_id: "newbie", role: "owner", joined_at: "2026-01-01" }] : [],
    team_invites: [], signup_sources: [],
  }, {
    sessions: { [jwt("newbie")]: newbie },
    unique: { teams: [["id"]], team_members: [["id"]], signup_sources: [["team_id"]] },
    columns: { signup_sources: SOURCE_COLUMNS },
  });
  const logs = [];
  const client = { ...db.client, from: (t) => (t === "signup_sources" && sources ? { insert: sources } : db.client.from(t)) };
  const options = {
    mocks: { "next/server": nextServer, "@/lib/supabaseAdmin": { supabaseAdmin: client } },
    console: { error: (...a) => logs.push(a.join(" ")), warn() {}, log() {} },
  };
  const headers = { authorization: `Bearer ${jwt("newbie")}` };
  return {
    db, logs,
    saved: () => db.tables.signup_sources.map(({ created_at, ...r }) => r),
    afterSignup: (body) => callRoute(loadTs("src/app/api/auth/after-signup/route.ts", options).POST, { method: "POST", headers, body }),
    context: () => loadTs("src/lib/teamAuth.ts", options).getTeamContext(new Request("https://x.test", { headers })),
  };
}

test("a new workspace saves what the browser sent, cleaned again", async () => {
  const s = setup({ user: { user_metadata: { signup_source: { source: "older" } } } });
  const { status, body } = await s.afterSignup({ signup_source: { source: "FaceBook<script>", campaign: "a", referrer: "l.facebook.com", landing: "/?x=1", team_id: "t-other" } });
  assert.equal(status, 200);
  assert.deepEqual(body, { ok: true, is_new: true, pending_invites: 0, message: "Team created" });
  assert.deepEqual(s.saved(), [{ ...NOTHING, team_id: s.db.tables.teams[0].id, source: "facebookscript", campaign: "a", referrer: "l.facebook.com", landing: "/" }]);
});

test("without a usable body it falls back to what the email sign-up kept, then to an empty row", async () => {
  for (const body of [undefined, "not json", "null", { signup_source: null }, { signup_source: "x" }]) {
    const known = setup({ user: { user_metadata: { signup_source: { source: "TikTok", landing: "/" } } } });
    assert.equal((await known.afterSignup(body)).body.is_new, true);
    assert.equal(known.saved()[0].source, "tiktok");
    const unknown = setup({ user: { user_metadata: undefined } });
    assert.equal((await unknown.afterSignup(body)).status, 200);
    assert.deepEqual(unknown.saved(), [{ ...NOTHING, team_id: unknown.db.tables.teams[0].id }]);
  }
});

test("someone who already has a workspace is not recorded", async () => {
  const s = setup({ member: true });
  assert.equal((await s.afterSignup({ signup_source: { source: "facebook" } })).body.is_new, false);
  assert.equal((await s.context()).ok, true);
  const again = setup();
  await again.afterSignup({ signup_source: { source: "facebook" } });
  await again.afterSignup({ signup_source: { source: "google" } });
  assert.deepEqual(again.saved().map((r) => r.source), ["facebook"]);
  // Lost their old team long after signing up: a new workspace, not a new customer
  const old = setup({ user: { created_at: new Date(Date.now() - 200 * DAY).toISOString() } });
  assert.equal((await old.context()).ok, true);
  assert.equal(old.db.tables.teams.length, 1);
  assert.deepEqual(old.saved(), []);
});

test("a missing table, a database error, a crash or a hanging database never changes the sign-up", async () => {
  const missing = { code: "PGRST205", message: "Could not find the table 'public.signup_sources' in the schema cache" };
  for (const [name, sources] of Object.entries({
    missing: async () => ({ error: missing }),
    refused: async () => ({ error: { code: "XX000", message: "down" } }),
    rejected: async () => { throw new Error("network"); },
    thrown: () => { throw new Error("client"); },
    hanging: () => new Promise(() => {}),
  })) {
    const s = setup({ sources });
    const startedAt = Date.now();
    const { status, body } = await s.afterSignup({ signup_source: { source: "facebook" } });
    assert.equal(status, 200, name);
    assert.deepEqual(body, { ok: true, is_new: true, pending_invites: 0, message: "Team created" }, name);
    assert.ok(Date.now() - startedAt < 8000, name);
    assert.equal(s.logs.length, 1, name);
    assert.equal((await setup({ sources }).context()).ok, true, name);
  }
});

test("a workspace made on the first request is recorded from the email sign-up", async () => {
  const s = setup({ user: { user_metadata: { signup_source: { source: "newsletter", medium: "email" } } } });
  const result = await s.context();
  assert.equal(result.ok, true);
  assert.deepEqual(s.saved(), [{ ...NOTHING, team_id: result.ctx.teamId, source: "newsletter", medium: "email" }]);
  await s.context();
  assert.equal(s.saved().length, 1);
});

// ── /api/admin/sources ───────────────────────────────────────────────────────

const ago = (days) => new Date(Date.now() - days * DAY).toISOString();

async function report({ seed = {}, days = "", env = {}, authorization = "Bearer admin", error } = {}) {
  const db = fakeSupabase({ signup_sources: [], teams: [], platform_accounts: [], scheduled_posts: [], ...seed }, {
    maxRows: 1000, sessions: { [jwt("someone")]: { id: "someone" } },
  });
  const failing = { from: () => new Proxy({}, { get: (_, p) => (p === "then" ? (ok) => ok({ data: null, error }) : function () { return this; }) }) };
  const { GET } = loadTs("src/app/api/admin/sources/route.ts", {
    mocks: { "next/server": nextServer, "@/lib/supabaseAdmin": { supabaseAdmin: error ? failing : db.client } },
    env: { SUPPORT_ADMIN_SECRET: "admin", ...env },
  });
  const res = await callRoute(GET, { url: `https://clipdash.test/api/admin/sources?days=${days}`, headers: authorization ? { authorization } : {} });
  return { ...res, queries: db.calls.length };
}

const signup = (team_id, over = {}) => ({ ...NOTHING, team_id, created_at: ago(1), ...over });

test("only the owner's secret opens the report", async () => {
  for (const authorization of ["", "Bearer ", "Bearer wrong", `Bearer ${jwt("someone")}`]) {
    const r = await report({ authorization, seed: { signup_sources: [signup("t1")] } });
    assert.equal(r.status, 403, authorization);
    assert.deepEqual(r.body, { ok: false, error: "Unauthorized" });
    assert.equal(r.queries, 0);
  }
  for (const authorization of ["", "Bearer ", "Bearer undefined"]) {
    assert.equal((await report({ authorization, env: { SUPPORT_ADMIN_SECRET: "" } })).status, 403);
  }
});

test("each group counts sign-ups and how far they got", async () => {
  const fb = { source: "facebook", medium: "cpc", campaign: "a", content: "video" };
  const sub = "sub_1";
  const { status, body } = await report({ seed: {
    signup_sources: [
      signup("paid", fb), signup("trial", fb), signup("cancelled", fb), signup("failed", fb), signup("abandoned", { ...fb, term: "other", referrer: "l.facebook.com" }),
      signup("visitor", { source: "facebook", medium: "cpc", campaign: "b" }), signup("linked", { referrer: "www.reddit.com" }), signup("unknown"),
    ],
    teams: [
      { id: "paid", plan_status: "active", stripe_subscription_id: sub, trial_ends_at: null },
      { id: "trial", plan_status: "trialing", stripe_subscription_id: sub, trial_ends_at: ago(-5) },
      { id: "cancelled", plan_status: "canceled", stripe_subscription_id: sub, trial_ends_at: ago(3) },
      { id: "failed", plan_status: "past_due", stripe_subscription_id: sub, trial_ends_at: null },
      { id: "abandoned", plan_status: "inactive", stripe_subscription_id: sub, trial_ends_at: null },
      ...["visitor", "linked", "unknown"].map((id) => ({ id, plan_status: null, stripe_subscription_id: null, trial_ends_at: null })),
      { id: "before-tracking", plan_status: "active", stripe_subscription_id: sub, trial_ends_at: null },
    ],
    platform_accounts: [{ id: "a1", team_id: "paid" }, { id: "a2", team_id: "paid" }, { id: "a3", team_id: "trial" }, { id: "a4", team_id: "before-tracking" }],
    scheduled_posts: [{ id: "p1", team_id: "paid", status: "posted" }, { id: "p2", team_id: "paid", status: "posted" }, { id: "p3", team_id: "trial", status: "scheduled" }],
  } });
  assert.equal(status, 200);
  const none = { connected: 0, posted: 0, started: 0, paying: 0 };
  const untagged = { source: null, medium: null, campaign: null, content: null };
  assert.equal(body.rows[0].signups, 5); // biggest first
  const sorted = (rows) => rows.map((r) => JSON.stringify(r)).sort();
  assert.deepEqual(sorted(body.rows), sorted([
    { ...fb, referrer: null, signups: 5, connected: 2, posted: 1, started: 4, paying: 1 },
    { source: "facebook", medium: "cpc", campaign: "b", content: null, referrer: null, signups: 1, ...none },
    { ...untagged, referrer: "www.reddit.com", signups: 1, ...none },
    { ...untagged, referrer: null, signups: 1, ...none },
  ]));
  assert.doesNotMatch(JSON.stringify(body), /sub_1|"paid"|team_id/);
});

test("the period and STATS_EXCLUDE_TEAM_IDS leave sign-ups out", async () => {
  const seed = { signup_sources: [signup("t1", { created_at: ago(2) }), signup("t2", { created_at: ago(20) }), signup("t3", { created_at: ago(80) }), signup("t4", { created_at: ago(400) })] };
  const count = async (days, env) => (await report({ seed, days, env })).body.rows.reduce((n, r) => n + r.signups, 0);
  assert.deepEqual([await count("7"), await count("30"), await count("90"), await count("0"), await count("x")], [1, 2, 3, 4, 4]);
  assert.equal(await count("0", { STATS_EXCLUDE_TEAM_IDS: "T1, t4" }), 2);
});

test("it counts past the database's 1000-row limit", async () => {
  const ids = Array.from({ length: 2300 }, (_, i) => `t${String(i).padStart(5, "0")}`);
  const { body } = await report({ seed: {
    signup_sources: ids.map((id) => signup(id, { source: "facebook" })),
    teams: ids.map((id) => ({ id, plan_status: "active", stripe_subscription_id: "s", trial_ends_at: null })),
    platform_accounts: ids.map((id) => ({ id: `a-${id}`, team_id: id })),
    // One busy team fills more than a page before the next team's post
    scheduled_posts: [...Array.from({ length: 1500 }, (_, i) => ({ id: `p${String(i).padStart(5, "0")}`, team_id: ids[0], status: "posted" })), { id: "z", team_id: ids[1], status: "posted" }],
  } });
  assert.deepEqual(plain(body.rows), [{ source: "facebook", medium: null, campaign: null, content: null, referrer: null, signups: 2300, connected: 2300, posted: 2, started: 2300, paying: 2300 }]);
});

test("a table that isn't there yet is said plainly; other errors stay private", async () => {
  for (const code of ["42P01", "PGRST205"]) {
    const { status, body } = await report({ error: { code, message: "no table" } });
    assert.equal(status, 200);
    assert.deepEqual(plain(body), { ok: true, missing_table: true, rows: [] });
  }
  const { status, body } = await report({ error: { code: "XX000", message: "secret detail" } });
  assert.equal(status, 500);
  assert.doesNotMatch(JSON.stringify(body), /secret detail/);
});

test("withdrawal before confirmation skips old campaign metadata and any browser attribution",async()=>{
  for(const analytics_consent of [false,"yes",null]){
    const s=setup({user:{user_metadata:{signup_source:{source:"earlier"}}}});
    const res=await s.afterSignup({analytics_consent,signup_source:{source:"later"}});
    assert.equal(res.body.is_new,true);
    assert.deepEqual(s.saved(),[]);
  }
  const allowed=setup({user:{user_metadata:{signup_source:{source:"earlier"}}}});
  await allowed.afterSignup({analytics_consent:true,signup_source:{source:"later"}});
  assert.equal(allowed.saved()[0].source,"later");
});
