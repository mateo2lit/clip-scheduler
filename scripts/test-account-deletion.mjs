// Run: node --test scripts/test-account-deletion.mjs
// DELETE /api/account/delete: billing stops first, every step is checked, and only the user's own
// data (and their own teams' data) goes. Loads the real route against an in-memory database that
// enforces the foreign keys from supabase/migrations/001_add_teams.sql.
import test from "node:test";
import assert from "node:assert/strict";
import { callRoute, loadTs, nextServer } from "./harness.mjs";
import fs from "node:fs";
import { fakeSupabase } from "./fakeSupabase.mjs";
import { ACCOUNT_REMOVED_MESSAGE } from "../src/lib/postingRules.ts";

const jwt = (sub, extra = {}) => `e30.${Buffer.from(JSON.stringify({ sub, ...extra })).toString("base64url")}.${sub}`;
const person = (id) => ({ id, email: `${id}@example.test`, email_confirmed_at: "2026-01-01T00:00:00Z" });
const PEOPLE = ["olga", "mike", "zoe"].map(person);

/** child.column → parent.id, and whether the database deletes the child along with the parent. */
const FOREIGN_KEYS = [
  ["team_members", "team_id", "teams", true], ["team_members", "user_id", "users", true],
  ["team_invites", "team_id", "teams", true], ["team_invites", "invited_by", "users", false],
  ["teams", "owner_id", "users", true],
  ["uploads", "team_id", "teams", false], ["scheduled_posts", "team_id", "teams", false],
  ["platform_accounts", "team_id", "teams", false], ["import_jobs", "team_id", "teams", false],
  ["scheduled_posts", "upload_id", "uploads", false], ["import_jobs", "upload_id", "uploads", false],
  ["uploads", "user_id", "users", false], ["scheduled_posts", "user_id", "users", false],
  ["platform_accounts", "user_id", "users", false], ["support_tickets", "user_id", "users", false],
  ["ai_clip_jobs", "team_id", "teams", true], ["ai_clip_audio_chunks", "job_id", "ai_clip_jobs", true],
];

/** Olga owns t-olga (Mike is in it) and is a member of Zoe's t-zoe. Mike has his own team too. */
function world() {
  const ids = (rows) => rows.map((r, i) => ({ id: r.id ?? `row${i}`, ...r }));
  return {
    teams: [
      { id: "t-olga", name: "My Team", owner_id: "olga", plan: "team", plan_status: "active", stripe_customer_id: "cus_olga", stripe_subscription_id: "sub_olga" },
      { id: "t-mike", name: "My Team", owner_id: "mike", plan: "none", plan_status: "inactive", stripe_customer_id: null, stripe_subscription_id: null },
      { id: "t-zoe", name: "Zoe's", owner_id: "zoe", plan: "team", plan_status: "active", stripe_customer_id: "cus_zoe", stripe_subscription_id: "sub_zoe" },
    ],
    team_members: ids([
      { team_id: "t-olga", user_id: "olga", role: "owner", joined_at: "2026-01-01" },
      { team_id: "t-mike", user_id: "mike", role: "owner", joined_at: "2026-01-01" },
      { team_id: "t-zoe", user_id: "zoe", role: "owner", joined_at: "2026-01-01" },
      { team_id: "t-olga", user_id: "mike", role: "member", joined_at: "2026-02-01" },
      { team_id: "t-zoe", user_id: "olga", role: "admin", joined_at: "2026-02-01" },
    ]),
    team_invites: ids([
      { team_id: "t-olga", email: "new@example.test", invited_by: "olga", status: "pending" },
      { team_id: "t-zoe", email: "olga@example.test", invited_by: "zoe", status: "accepted" },
      { team_id: "t-zoe", email: "other@example.test", invited_by: "zoe", status: "pending" },
    ]),
    uploads: [
      { id: "u1", user_id: "olga", team_id: "t-olga", bucket: "clips", file_path: "t-olga/a.mp4" },
      { id: "u2", user_id: "mike", team_id: "t-olga", bucket: "clips", file_path: "t-olga/mike.mp4" },
      { id: "u3", user_id: "olga", team_id: "t-olga", bucket: "clips", file_path: "t-mike/not-hers.mp4" },
      { id: "u4", user_id: "olga", team_id: "t-zoe", bucket: "clips", file_path: "t-zoe/olga.mp4" },
      { id: "u5", user_id: "olga", team_id: "t-zoe", bucket: "clips", file_path: "t-zoe/shared.mp4" },
      { id: "u8", user_id: "olga", team_id: "t-zoe", bucket: "clips", file_path: "olga/shared.mp4" },
      { id: "u6", user_id: "zoe", team_id: "t-zoe", bucket: "clips", file_path: "t-zoe/zoe.mp4" },
      { id: "u7", user_id: "mike", team_id: "t-mike", bucket: "clips", file_path: "t-mike/own.mp4" },
    ],
    scheduled_posts: [
      { id: "p1", user_id: "olga", team_id: "t-olga", upload_id: "u1", status: "scheduled", thumbnail_path: null },
      { id: "p2", user_id: "mike", team_id: "t-olga", upload_id: "u2", status: "scheduled", thumbnail_path: null },
      { id: "p3", user_id: "olga", team_id: "t-zoe", upload_id: "u4", status: "posted", thumbnail_path: "t-zoe/thumbnails/olga.jpg" },
      { id: "p4", user_id: "zoe", team_id: "t-zoe", upload_id: "u5", status: "scheduled", thumbnail_path: null },
      { id: "p6", user_id: "zoe", team_id: "t-zoe", upload_id: "u8", status: "posted", thumbnail_path: null },
      { id: "p5", user_id: "mike", team_id: "t-mike", upload_id: "u7", status: "scheduled", thumbnail_path: null },
    ],
    platform_accounts: [
      { id: "a1", user_id: "olga", team_id: "t-olga", provider: "youtube", platform_user_id: "UC1", refresh_token: "r1", access_token: "x" },
      { id: "a2", user_id: "mike", team_id: "t-olga", provider: "tiktok", platform_user_id: "tt", refresh_token: "r2", access_token: "x" },
      { id: "a3", user_id: "zoe", team_id: "t-zoe", provider: "x", platform_user_id: "x", refresh_token: "r3", access_token: "x" },
    ],
    ai_clip_jobs: [{ id: "job1", user_id: "olga", team_id: "t-olga" }, { id: "job9", user_id: "zoe", team_id: "t-zoe" }],
    ai_clip_audio_chunks: [
      { id: "c1", job_id: "job1", storage_path: "ai_audio_chunks/job1/chunk_0.opus" },
      { id: "c2", job_id: "job1", storage_path: "ai_audio_chunks/job9/chunk_0.opus" },
    ],
    import_jobs: [{ id: "i1", user_id: "olga", team_id: "t-olga", upload_id: "u1" }],
    support_tickets: [{ id: "s1", user_id: "olga", team_id: "t-olga", email: "olga@example.test" }],
    notification_preferences: [{ id: "n1", user_id: "olga" }, { id: "n2", user_id: "mike" }],
    platform_defaults: [], vertical_conversions: [], overlay_burn_jobs: [],
  };
}

const FILES = [
  "t-olga/a.mp4", "t-olga/mike.mp4", "t-olga/thumbnails/1.jpg", "t-olga/brand/logo.png", "avatars/t-olga/avatar.png", "olga/old.mp4",
  "ai_audio_chunks/job1/chunk_0.opus", "t-zoe/olga.mp4", "t-zoe/thumbnails/olga.jpg",
  // Must survive Olga's deletion:
  "ai_audio_chunks/job9/chunk_0.opus", "t-zoe/shared.mp4", "olga/shared.mp4", "t-zoe/zoe.mp4", "t-mike/own.mp4", "t-mike/not-hers.mp4", "avatars/t-mike/avatar.png",
];
const SURVIVORS = FILES.slice(9);

const stripeMissing = () => Object.assign(new Error("No such subscription"), { code: "resource_missing" });

function setup({ seed = world(), stripe = {}, failOn, missingTables = [], maxRows = null, files = FILES, revoke } = {}) {
  const db = fakeSupabase(seed, {
    maxRows,
    objects: Object.fromEntries(files.map((f) => [`clips/${f}`, { size: 1 }])),
    users: Object.fromEntries(PEOPLE.map((p) => [p.id, p])),
    sessions: Object.fromEntries(PEOPLE.flatMap((p) => [[jwt(p.id), p], [jwt(p.id, { client_id: "c" }), p]])),
  });
  const log = [];
  const users = new Set(PEOPLE.map((p) => p.id));

  /** Deletes what refers to `gone` rows of `parent`, or returns the constraint that forbids it. */
  function cascade(parent, gone) {
    for (const [child, column, to, deletes] of FOREIGN_KEYS) {
      if (to !== parent) continue;
      const hit = (db.tables[child] ?? []).filter((r) => gone.includes(r[column]));
      if (hit.length === 0) continue;
      if (!deletes) return `${child}.${column}`;
      db.tables[child] = db.tables[child].filter((r) => !hit.includes(r));
      const blocked = cascade(child, hit.map((r) => r.id));
      if (blocked) return blocked;
    }
    return null;
  }
  function deleteWithKeys(parent, gone, before) {
    const blocked = cascade(parent, gone);
    if (!blocked) return null;
    for (const t of Object.keys(db.tables)) db.tables[t] = before[t] ?? [];
    return { code: "23503", message: `violates foreign key constraint ${blocked}` };
  }

  const client = {
    ...db.client,
    from(table) {
      const q = db.client.from(table);
      let deleting = false;
      const wrapped = new Proxy({}, {
        get(_, prop) {
          if (prop === "then") {
            return (ok, bad) => (async () => {
              if (missingTables.includes(table)) return { data: null, error: { code: "PGRST205", message: `Could not find the table '${table}'` } };
              const fault = failOn?.({ table, deleting });
              if (fault) return { data: null, error: { message: fault } };
              const before = structuredClone(db.tables);
              const res = await q;
              if (!deleting) return res;
              const left = new Set(db.tables[table].map((r) => r.id));
              const gone = (before[table] ?? []).map((r) => r.id).filter((id) => !left.has(id));
              if (gone.length) log.push(`delete ${table}`);
              const error = deleteWithKeys(table, gone, before);
              return error ? { data: null, error } : res;
            })().then(ok, bad);
          }
          return (...a) => { if (prop === "delete") deleting = true; q[prop](...a); return wrapped; };
        },
      });
      return wrapped;
    },
    storage: {
      from: (bucket) => ({
        async list(folder, { limit, offset }) {
          const names = new Map();
          for (const key of db.storage.objects.keys()) {
            if (!key.startsWith(`${bucket}/${folder}/`)) continue;
            const [first, ...rest] = key.slice(`${bucket}/${folder}/`.length).split("/");
            names.set(first, rest.length ? null : key);
          }
          return { data: [...names].sort().map(([name, id]) => ({ name, id })).slice(offset, offset + limit), error: null };
        },
        async remove(paths) {
          assert.ok(paths.length <= 1000);
          const fault = failOn?.({ storage: true });
          if (fault) return { data: null, error: { message: fault } };
          log.push("remove files");
          return db.client.storage.from(bucket).remove(paths);
        },
      }),
    },
    auth: {
      ...db.client.auth,
      admin: {
        ...db.client.auth.admin,
        async deleteUser(id) {
          if (!users.has(id)) return { data: null, error: { status: 404, code: "user_not_found", message: "User not found" } };
          const fault = failOn?.({ auth: true });
          if (fault) return { data: null, error: { status: 500, message: fault } };
          const error = deleteWithKeys("users", [id], structuredClone(db.tables));
          if (error) return { data: null, error: { status: 500, message: error.message } };
          users.delete(id);
          log.push("delete login");
          return { data: {}, error: null };
        },
      },
    },
  };

  const subscriptions = { cus_olga: [{ id: "sub_olga", status: "active" }], cus_zoe: [{ id: "sub_zoe", status: "active" }] };
  const cancelled = [];
  const expired = [];
  const stripeClient = {
    checkout: {
      sessions: {
        list: stripe.checkouts ?? (async () => ({ data: [{ id: "cs_open" }], has_more: false })),
        expire: async (id) => { await stripe.expire?.(id); expired.push(id); },
        retrieve: async (id) => ({ id, ...(await stripe.session?.(id)) }),
      },
    },
    subscriptions: {
      list: stripe.list ?? (async ({ customer }) => ({ data: subscriptions[customer] ?? [], has_more: false })),
      cancel: async (id) => {
        await stripe.cancel?.(id);
        log.push(`cancel ${id}`);
        cancelled.push(id);
      },
    },
  };
  const revoked = [];
  const route = loadTs("src/app/api/account/delete/route.ts", {
    mocks: {
      "next/server": nextServer,
      "@/lib/supabaseAdmin": { supabaseAdmin: client },
      "@/lib/stripe": { getStripe: () => stripeClient },
      "@/lib/googleRevoke": { revokeYouTubeAccounts: async (list) => { revoked.push(...list.map((a) => a.id)); await revoke?.(list, client); } },
    },
  });
  return {
    db, log, users, cancelled, expired, revoked, subscriptions,
    files: () => [...db.storage.objects.keys()].map((k) => k.slice("clips/".length)).sort(),
    del: (who = "olga", extra) => callRoute(route.DELETE, { method: "DELETE", headers: { authorization: `Bearer ${jwt(who, extra)}` } }),
  };
}
const idsOf = (s, table) => s.db.tables[table].map((r) => r.id);

test("an owner's account: billing first, login last, and everything of theirs and their team's is gone", async () => {
  const s = setup();
  const res = await s.del();
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.equal(res.body.ok, true);
  assert.deepEqual(s.cancelled, ["sub_olga"], "and no one else's subscription");
  assert.deepEqual(s.expired, ["cs_open"]);
  assert.equal(s.log[0], "cancel sub_olga");
  assert.equal(s.log.at(-1), "delete login");
  assert.deepEqual([...s.users], ["mike", "zoe"]);
  assert.deepEqual(s.revoked.sort(), ["a1", "a2"]);
  assert.deepEqual(idsOf(s, "teams"), ["t-mike", "t-zoe"]);
  assert.deepEqual(idsOf(s, "platform_accounts"), ["a3"]);
  for (const t of ["import_jobs", "support_tickets"]) assert.deepEqual(idsOf(s, t), []);
  assert.deepEqual(idsOf(s, "ai_clip_jobs"), ["job9"]);
  assert.deepEqual(idsOf(s, "notification_preferences"), ["n2"]);
  assert.deepEqual(s.db.tables.team_invites.map((i) => i.email), ["other@example.test"]);
});

test("teammates keep their own workspace, and other teams keep their content", async () => {
  const s = setup();
  await s.del();
  assert.deepEqual(s.db.tables.team_members.map((m) => `${m.user_id}@${m.team_id}`).sort(), ["mike@t-mike", "zoe@t-zoe"]);
  assert.deepEqual(idsOf(s, "scheduled_posts"), ["p4", "p6", "p5"]);
  // u5 and u8 are Olga's uploads that Zoe's posts use: they stay, as Zoe's
  assert.deepEqual(s.db.tables.uploads.map((u) => `${u.id}:${u.user_id}`), ["u5:zoe", "u8:zoe", "u6:zoe", "u7:mike"]);
});

test("leaving a team by deleting the account doesn't end a Google login the team still uses", async () => {
  const channel = (id, user_id, team_id) => ({ id, user_id, team_id, provider: "youtube", platform_user_id: `UC-${id}`, refresh_token: `token-${id}`, access_token: "x" });
  const seed = world();
  // Olga connected one channel in Zoe's team, where Zoe has another. One Google login can hold both.
  seed.platform_accounts.push(channel("olgas", "olga", "t-zoe"), channel("zoes", "zoe", "t-zoe"));
  const ended = [];
  const s = setup({
    seed,
    revoke: (list, client) => loadTs("src/lib/googleRevoke.ts", {
      mocks: { "./supabaseAdmin": { supabaseAdmin: client } },
      fetch: async (_url, { body }) => { ended.push(new URLSearchParams(body).get("token")); return new Response(""); },
    }).revokeYouTubeAccounts(list),
  });
  const res = await s.del();
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.deepEqual(ended, ["r1"], "only the channel of her own team, which is deleted with her");
  assert.deepEqual(idsOf(s, "platform_accounts"), ["a3", "zoes"]);
});

test("deleting a team doesn't end the Google login a member still uses in another team", async () => {
  const channel = (id, team_id) => ({ id, user_id: "mike", team_id, provider: "youtube", platform_user_id: `UC-${id}`, refresh_token: `token-${id}`, access_token: "x" });
  const seed = world();
  seed.platform_accounts.push(channel("mikes-here", "t-olga"), channel("mikes-own", "t-mike"));
  const ended = [];
  const s = setup({
    seed,
    revoke: (list, client) => loadTs("src/lib/googleRevoke.ts", {
      mocks: { "./supabaseAdmin": { supabaseAdmin: client } },
      fetch: async (_url, { body }) => { ended.push(new URLSearchParams(body).get("token")); return new Response(""); },
    }).revokeYouTubeAccounts(list),
  });
  assert.equal((await s.del()).status, 200);
  assert.ok(!ended.includes("token-mikes-here"), ended.join());
  assert.ok(ended.includes("r1"), "the owner's own login still ends");
  assert.deepEqual(idsOf(s, "platform_accounts"), ["a3", "mikes-own"]);
});

test("only files inside the user's or their team's folders are removed", async () => {
  const s = setup();
  await s.del();
  assert.deepEqual(s.files(), [...SURVIVORS].sort());
});

test("a member's account: the team they were in is untouched", async () => {
  const s = setup();
  assert.equal((await s.del("mike")).status, 200);
  assert.deepEqual(s.cancelled, []);
  assert.deepEqual(idsOf(s, "teams"), ["t-olga", "t-zoe"]);
  assert.deepEqual(s.db.tables.team_members.filter((m) => m.team_id === "t-olga").map((m) => m.user_id), ["olga"]);
  assert.deepEqual(idsOf(s, "scheduled_posts"), ["p1", "p3", "p4", "p6"]);
  assert.ok(s.files().includes("t-olga/a.mp4"));
  assert.ok(!s.files().includes("t-olga/mike.mp4"));
  assert.ok(!s.files().includes("t-mike/own.mp4"));
});

test("a plan on the user's own team is cancelled even while they work in someone else's", async () => {
  const s = setup();
  // Olga joined Zoe's team last, so that is the active one; her own team still bills.
  assert.equal((await s.del("olga")).status, 200);
  assert.deepEqual(s.cancelled, ["sub_olga"]);
});

test("every live subscription of the customer is cancelled, not only the saved one", async () => {
  const s = setup();
  s.subscriptions.cus_olga = [{ id: "sub_olga", status: "canceled" }, { id: "sub_two", status: "trialing" }, { id: "sub_three", status: "past_due" }];
  assert.equal((await s.del()).status, 200);
  assert.deepEqual(s.cancelled.sort(), ["sub_three", "sub_two"]);
});

// ── When something fails ─────────────────────────────────────────────────────

const untouched = (s) => {
  assert.deepEqual(s.db.tables, world());
  assert.deepEqual(s.files(), [...FILES].sort());
  assert.ok(s.users.has("olga"));
  assert.deepEqual(s.revoked, []);
};

for (const [label, stripe] of [
  ["listing open checkouts fails", { checkouts: async () => { throw new Error("timeout"); } }],
  ["a checkout can't be closed and is still open", { expire: async () => { throw new Error("no"); }, session: async () => ({ status: "open" }) }],
  ["a checkout can't be closed or read", { expire: async () => { throw new Error("no"); }, session: async () => { throw new Error("timeout"); } }],
  ["listing subscriptions fails", { list: async () => { throw new Error("timeout"); } }],
  ["cancelling fails", { cancel: async () => { throw Object.assign(new Error("api down"), { code: "api_error" }); } }],
  ["Stripe knows nothing about a plan we say is running", { list: async () => { throw stripeMissing(); }, cancel: async () => { throw stripeMissing(); } }],
]) {
  test(`${label}: nothing is deleted and the user is told so`, async () => {
    const s = setup({ stripe });
    const res = await s.del();
    assert.equal(res.status, 502);
    assert.equal(res.body.ok, false);
    assert.match(res.body.error, /Nothing was deleted/);
    untouched(s);
  });
}

test("a checkout paid while it was being closed: the subscription it made is cancelled too", async () => {
  // The first subscription list doesn't show it yet
  const s = setup({ stripe: { expire: async () => { throw new Error("already complete"); }, session: async () => ({ status: "complete", subscription: "sub_new" }) } });
  assert.equal((await s.del()).status, 200);
  assert.deepEqual(s.cancelled.sort(), ["sub_new", "sub_olga"]);
});

test("a customer Stripe no longer knows has no checkouts to close", async () => {
  const s = setup({ stripe: { checkouts: async () => { throw stripeMissing(); } } });
  assert.equal((await s.del()).status, 200);
});

test("a thumbnail a teammate's post still uses is kept", async () => {
  const seed = world();
  seed.scheduled_posts.find((p) => p.id === "p4").thumbnail_path = "t-zoe/thumbnails/olga.jpg";
  seed.scheduled_posts.find((p) => p.id === "p6").thumbnail_path = "olga/old.mp4";
  const s = setup({ seed });
  assert.equal((await s.del()).status, 200);
  assert.deepEqual(s.files(), [...SURVIVORS, "t-zoe/thumbnails/olga.jpg", "olga/old.mp4"].sort());
});

test("teammates' waiting posts through the user's accounts are stopped with the reason", async () => {
  const seed = world();
  seed.platform_accounts.push({ id: "a4", user_id: "olga", team_id: "t-zoe", provider: "x", platform_user_id: "o", refresh_token: "r", access_token: "x" });
  const post = (id, status, platform_account_id) => ({ id, user_id: "zoe", team_id: "t-zoe", upload_id: "u6", status, platform_account_id, thumbnail_path: null });
  seed.scheduled_posts.push(post("w1", "scheduled", "a4"), post("w2", "posted", "a4"), post("w3", "scheduled", "a3"), post("w4", "pending_approval", "a4"));
  const s = setup({ seed });
  assert.equal((await s.del()).status, 200);
  const got = Object.fromEntries(s.db.tables.scheduled_posts.map((p) => [p.id, [p.status, p.last_error]]));
  assert.deepEqual([got.w1, got.w2, got.w3], [["failed", ACCOUNT_REMOVED_MESSAGE], ["posted", undefined], ["scheduled", undefined]]);
  assert.deepEqual(got.w4, ["failed", ACCOUNT_REMOVED_MESSAGE], "a post waiting for approval too: nobody could approve it any more");
});

test("the user's API keys, upload tickets and activity go first, so nothing can be added meanwhile", async () => {
  const seed = world();
  for (const t of ["api_keys", "upload_tickets", "api_audit_log"]) seed[t] = [{ id: `${t}-o`, user_id: "olga", team_id: "t-zoe" }, { id: `${t}-m`, user_id: "mike", team_id: "t-olga" }, { id: `${t}-z`, user_id: "zoe", team_id: "t-zoe" }];
  const s = setup({ seed });
  assert.equal((await s.del()).status, 200);
  for (const t of ["api_keys", "upload_tickets", "api_audit_log"]) assert.deepEqual(idsOf(s, t), [`${t}-z`], t);
});

test("the delete dialog names the user's own teams whatever their role in the current one", () => {
  const page = fs.readFileSync(new URL("../src/app/settings/page.tsx", import.meta.url), "utf8");
  const dialog = page.slice(page.indexOf('id="delete-account-title"'), page.indexOf('id="delete-confirm"'));
  const at = dialog.indexOf("Any team you own, with everything your teammates added to it, and its subscription");
  assert.ok(at > 0);
  const list = dialog.slice(dialog.indexOf("All connected platform accounts"), at);
  assert.doesNotMatch(list, /teamRole/, "the line isn't behind a role check");
});

test("a subscription that is already cancelled doesn't stop the deletion", async () => {
  const seed = world();
  seed.teams[0].plan_status = "canceled";
  const s = setup({ seed, stripe: { list: async () => { throw stripeMissing(); }, cancel: async () => { throw stripeMissing(); } } });
  assert.equal((await s.del()).status, 200);
  assert.ok(!s.users.has("olga"));
});

for (const table of ["teams", "team_members"]) {
  test(`reading ${table} fails at the start: nothing is deleted and nothing is cancelled`, async () => {
    const s = setup({ failOn: (q) => q.table === table && !q.deleting && "timeout" });
    const res = await s.del();
    assert.equal(res.status, 500);
    assert.match(res.body.error, /Nothing was deleted/);
    assert.deepEqual(s.cancelled, []);
    untouched(s);
  });
}

test("a team that seems to have two owners is left for a person to sort out", async () => {
  for (const change of [
    (w) => { w.team_members[3].role = "owner"; }, // Mike is also an owner of Olga's team
    (w) => { w.team_members[4].role = "owner"; }, // Olga is an owner of Zoe's team
  ]) {
    const seed = world();
    change(seed);
    const s = setup({ seed });
    const res = await s.del();
    assert.equal(res.status, 409);
    assert.match(res.body.error, /Nothing was deleted/);
    assert.deepEqual(s.db.tables, seed);
    assert.deepEqual(s.cancelled, []);
  }
});

for (const [label, fault] of [
  ["posts", (q) => q.deleting && q.table === "scheduled_posts"],
  ["accounts", (q) => q.deleting && q.table === "platform_accounts"],
  ["files", (q) => q.storage],
  ["shared-file checks", (q) => q.table === "uploads" && !q.deleting],
  ["import jobs", (q) => q.deleting && q.table === "import_jobs"],
  ["uploads", (q) => q.deleting && q.table === "uploads"],
  ["invites", (q) => q.deleting && q.table === "team_invites"],
  ["memberships", (q) => q.deleting && q.table === "team_members"],
  ["the team", (q) => q.deleting && q.table === "teams"],
  ["the login", (q) => q.auth],
]) {
  test(`deleting ${label} fails: it is reported, the login stays, and trying again finishes the job`, async () => {
    let broken = true;
    const s = setup({ failOn: (q) => broken && fault(q) && "database error" });
    const res = await s.del();
    assert.equal(res.status, 500);
    assert.equal(res.body.ok, false);
    assert.match(res.body.error, /try again, or contact support/);
    assert.ok(!/Nothing was deleted/.test(res.body.error));
    assert.ok(s.users.has("olga"));
    if (label === "files") assert.ok(idsOf(s, "uploads").includes("u1"), "rows that name the files are kept for the retry");
    broken = false;
    assert.equal((await s.del()).status, 200);
    assert.ok(!s.users.has("olga"));
    assert.deepEqual(idsOf(s, "teams"), ["t-mike", "t-zoe"]);
    assert.deepEqual(s.files(), [...SURVIVORS].sort());
  });
}

test("a second click after the account is gone is a success", async () => {
  const s = setup();
  await s.del();
  assert.equal((await s.del()).status, 200);
});

test("tables this database doesn't have are skipped", async () => {
  const missingTables = ["api_keys", "upload_tickets", "api_audit_log", "ai_clip_jobs", "ai_clip_audio_chunks", "import_jobs", "vertical_conversions", "overlay_burn_jobs", "support_tickets", "notification_preferences", "platform_defaults"];
  const seed = world();
  for (const t of missingTables) delete seed[t];
  const s = setup({ seed, missingTables });
  assert.equal((await s.del()).status, 200);
  assert.ok(!s.users.has("olga"));
});

test("more than 1000 uploads: every file goes", async () => {
  const seed = world();
  const many = Array.from({ length: 2300 }, (_, i) => `t-zoe/bulk/${i}.mp4`);
  many.forEach((file_path, i) => seed.uploads.push({ id: `b${String(i).padStart(5, "0")}`, user_id: "olga", team_id: "t-zoe", bucket: "clips", file_path }));
  const s = setup({ seed, maxRows: 1000, files: [...FILES, ...many] });
  assert.equal((await s.del()).status, 200);
  assert.deepEqual(s.files(), [...SURVIVORS].sort());
});

test("only a website session can delete an account", async () => {
  const s = setup();
  assert.equal((await s.del("olga", { client_id: "c" })).status, 401);
  assert.equal((await s.del("nobody")).status, 401);
  untouched(s);
});
