// Run: node --test scripts/test-team-invites.mjs
// Team invites, leaving and removing members, and the workspace everyone has. Loads the real
// routes against an in-memory database.
import test from "node:test";
import assert from "node:assert/strict";
import { callRoute, loadTs, nextServer } from "./harness.mjs";
import { fakeSupabase } from "./fakeSupabase.mjs";

const jwt = (sub, extra = {}) => `e30.${Buffer.from(JSON.stringify({ sub, ...extra })).toString("base64url")}.${sub}`;
const person = (id, over = {}) => ({ id, email: `${id}@example.test`, email_confirmed_at: "2026-01-01T00:00:00Z", ...over });

const OWNER = person("owner");
const ANNA = person("anna"); // has her own workspace and a running plan
const NEWBIE = person("newbie"); // confirmed, no workspace yet
const INVITE = "11111111-1111-4111-8111-111111111111";

function setup({ seed = {}, unique, people = [OWNER, ANNA, NEWBIE] } = {}) {
  const db = fakeSupabase({
    teams: [
      { id: "t-owner", name: "Studio", owner_id: "owner", plan: "team", plan_status: "active", stripe_subscription_id: "sub_o", created_at: "2026-01-01" },
      { id: "t-anna", name: "My Team", owner_id: "anna", plan: "creator", plan_status: "active", stripe_subscription_id: "sub_a", created_at: "2026-01-02" },
    ],
    team_members: [
      { id: "m1", team_id: "t-owner", user_id: "owner", role: "owner", joined_at: "2026-01-01" },
      { id: "m2", team_id: "t-anna", user_id: "anna", role: "owner", joined_at: "2026-01-02" },
    ],
    team_invites: [],
    ...seed,
  }, {
    unique: unique ?? { teams: [["id"]], team_members: [["id"], ["team_id", "user_id"]], team_invites: [["id"], ["team_id", "email"]] },
    users: Object.fromEntries(people.map((p) => [p.id, p])),
    sessions: Object.fromEntries(people.flatMap((p) => [[jwt(p.id), p], [jwt(p.id, { client_id: "c" }), p]])),
  });
  const emails = [];
  const mocks = {
    "next/server": nextServer,
    "@/lib/supabaseAdmin": { supabaseAdmin: db.client },
    "@/lib/email": { sendTeamInviteEmail: async (...a) => { emails.push(a); return true; } },
  };
  const route = (path) => loadTs(`src/app/api/${path}/route.ts`, { mocks });
  const as = (who, extra) => ({ authorization: `Bearer ${jwt(who, extra)}` });
  const members = (team) => db.tables.team_members.filter((m) => m.team_id === team).map((m) => m.user_id).sort();
  return {
    db, emails, members,
    invite: (email, who = "owner") => callRoute(route("team/invite").POST, { method: "POST", headers: as(who), body: { email } }),
    remove: (userId, who = "owner") => callRoute(route("team/invite").DELETE, { method: "DELETE", headers: as(who), url: `https://clipdash.test/api/team/invite?userId=${userId}` }),
    list: (who, extra) => callRoute(route("team/invites").GET, { headers: as(who, extra) }),
    answer: (who, inviteId, action, extra) => callRoute(route("team/invites").POST, { method: "POST", headers: as(who, extra), body: { inviteId, action } }),
    leave: (who) => callRoute(route("team/leave").POST, { method: "POST", headers: as(who) }),
    afterSignup: (who, extra) => callRoute(route("auth/after-signup").POST, { method: "POST", headers: as(who, extra) }),
    context: async (who, extra) => {
      const r = await loadTs("src/lib/teamAuth.ts", { mocks }).getTeamContext(new Request("https://x.test", { headers: as(who, extra) }));
      return r.ok ? { ...r.ctx } : { status: r.error.status };
    },
  };
}
const pending = (over = {}) => ({ id: INVITE, team_id: "t-owner", email: "anna@example.test", invited_by: "owner", status: "pending", created_at: "2026-02-01", ...over });

// ── Inviting ─────────────────────────────────────────────────────────────────

test("inviting someone only records an invite, and the answer is the same whether or not they have an account", async () => {
  const s = setup();
  const known = await s.invite("Anna@Example.test");
  const unknown = await s.invite("stranger@example.test");
  assert.equal(known.status, 200);
  assert.deepEqual(known.body, unknown.body);
  assert.deepEqual(s.members("t-owner"), ["owner"]);
  assert.deepEqual(s.members("t-anna"), ["anna"]);
  assert.deepEqual(s.db.tables.teams.map((t) => t.id), ["t-owner", "t-anna"]);
  assert.deepEqual(s.db.tables.team_invites.map((i) => i.email), ["anna@example.test", "stranger@example.test"]);
  assert.equal(s.emails.length, 2);
  assert.equal((await s.context("anna")).teamId, "t-anna");
});

test("only a running Team plan can invite, and only real addresses", async () => {
  for (const plan of [{ plan: "creator", plan_status: "active" }, { plan: "team", plan_status: "past_due" }, { plan: "team", plan_status: "canceled" }]) {
    const s = setup();
    Object.assign(s.db.tables.teams[0], plan);
    assert.equal((await s.invite("x@example.test")).status, 403, JSON.stringify(plan));
    assert.equal(s.emails.length, 0);
  }
  const s = setup();
  for (const bad of ["", "x", "@", "a@b", "a b@example.test", "a@example.test,b@example.test"]) {
    assert.equal((await s.invite(bad)).status, 400, bad);
  }
});

test("the same address can't be invited twice, but someone who left can be invited again", async () => {
  const s = setup({ seed: { team_invites: [pending()] } });
  assert.equal((await s.invite("anna@example.test")).status, 400);
  s.db.tables.team_invites[0].status = "accepted";
  assert.equal((await s.invite("anna@example.test")).status, 200);
  assert.deepEqual(s.db.tables.team_invites.map((i) => i.status), ["pending"]);
});

// ── Listing and answering ────────────────────────────────────────────────────

test("a person sees only invites to their own confirmed address, and hears about their running plan", async () => {
  const s = setup({ seed: { team_invites: [pending(), pending({ id: INVITE.replace(/1/g, "2"), email: "newbie@example.test" })] } });
  const { status, body } = await s.list("anna");
  assert.equal(status, 200);
  assert.deepEqual(body.invites, [{ id: INVITE, teamName: "Studio", invitedBy: "owner@example.test", createdAt: "2026-02-01" }]);
  assert.equal(body.ownPlanRunning, true);
  assert.deepEqual(body.currentTeam, { name: "My Team", role: "owner" });
  assert.equal((await s.list("newbie")).body.ownPlanRunning, false);
});

test("accepting joins the team, makes it the active one, and leaves the person's own workspace alone", async () => {
  const s = setup({ seed: { team_invites: [pending()] } });
  const before = structuredClone(s.db.tables.teams);
  assert.equal((await s.answer("anna", INVITE, "accept")).status, 200);
  assert.deepEqual(s.members("t-owner"), ["anna", "owner"]);
  assert.deepEqual(s.members("t-anna"), ["anna"]);
  assert.deepEqual(s.db.tables.teams, before);
  assert.deepEqual(await s.context("anna"), { userId: "anna", teamId: "t-owner", role: "member" });
  assert.equal(s.db.tables.team_invites[0].status, "accepted");
});

test("an invite can't be used by anyone else, or before the address is confirmed, or by an OAuth client", async () => {
  const unconfirmed = person("anna", { email_confirmed_at: undefined });
  for (const action of ["accept", "decline"]) {
    const s = setup({ seed: { team_invites: [pending()] } });
    assert.equal((await s.answer("newbie", INVITE, action)).status, 404);
    assert.equal((await s.answer("anna", INVITE, action, { client_id: "c" })).status, 401);
    const u = setup({ seed: { team_invites: [pending()] }, people: [OWNER, unconfirmed] });
    assert.equal((await u.answer("anna", INVITE, action)).status, 403);
    assert.equal((await u.list("anna")).status, 403);
    for (const x of [s, u]) {
      assert.deepEqual(x.members("t-owner"), ["owner"]);
      assert.equal(x.db.tables.team_invites[0].status, "pending");
    }
  }
});

test("the plan and the team size are checked again on accept", async () => {
  const lapsed = setup({ seed: { team_invites: [pending()] } });
  lapsed.db.tables.teams[0].plan = "creator";
  assert.equal((await lapsed.answer("anna", INVITE, "accept")).status, 403);
  const full = setup({ seed: { team_invites: [pending()] } });
  for (let i = 0; i < 4; i++) full.db.tables.team_members.push({ id: `x${i}`, team_id: "t-owner", user_id: `x${i}`, role: "member", joined_at: "2026-01-03" });
  assert.equal((await full.answer("anna", INVITE, "accept")).status, 403);
  for (const s of [lapsed, full]) {
    assert.ok(!s.members("t-owner").includes("anna"));
    assert.equal(s.db.tables.team_invites[0].status, "pending");
  }
});

test("a double click joins once, and both answers are a success", async () => {
  const s = setup({ seed: { team_invites: [pending()] } });
  const both = await Promise.all([s.answer("anna", INVITE, "accept"), s.answer("anna", INVITE, "accept")]);
  assert.deepEqual(both.map((r) => r.status), [200, 200]);
  assert.deepEqual(s.members("t-owner"), ["anna", "owner"]);
});

test("a used invite doesn't let someone back in after they were removed", async () => {
  const s = setup({ seed: { team_invites: [pending()] } });
  await s.answer("anna", INVITE, "accept");
  assert.equal((await s.remove("anna")).status, 200);
  assert.equal((await s.answer("anna", INVITE, "accept")).status, 404);
  assert.deepEqual(s.members("t-owner"), ["owner"]);
});

test("if joining fails, the invite stays usable", async () => {
  const s = setup({ seed: { team_invites: [pending()] } });
  const from = s.db.client.from;
  s.db.client.from = (table) => {
    const q = from(table);
    return table !== "team_members" ? q : new Proxy(q, {
      get: (t, p) => (p === "insert" ? () => Promise.resolve({ data: null, error: { message: "down" } }) : t[p]),
    });
  };
  assert.equal((await s.answer("anna", INVITE, "accept")).status, 500);
  assert.equal(s.db.tables.team_invites[0].status, "pending");
});

test("declining removes the invite and changes nothing else", async () => {
  const s = setup({ seed: { team_invites: [pending()] } });
  assert.equal((await s.answer("anna", INVITE, "decline")).status, 200);
  assert.deepEqual(s.db.tables.team_invites, []);
  assert.deepEqual(s.members("t-owner"), ["owner"]);
  assert.equal((await s.answer("anna", INVITE, "accept")).status, 404);
});

// ── Removing and leaving ─────────────────────────────────────────────────────

test("removing someone who isn't in the team changes nothing", async () => {
  const s = setup();
  const before = structuredClone(s.db.tables);
  assert.equal((await s.remove("anna")).status, 404);
  assert.equal((await s.remove("nobody")).status, 404);
  assert.deepEqual(s.db.tables, before);
});

for (const how of ["remove", "leave"]) {
  test(`${how}: a member goes back to the workspace they had, or gets one if they have none`, async () => {
    const s = setup();
    s.db.tables.team_members.push(
      { id: "a", team_id: "t-owner", user_id: "anna", role: "member", joined_at: "2026-03-01" },
      { id: "n", team_id: "t-owner", user_id: "newbie", role: "member", joined_at: "2026-03-01" },
    );
    for (const who of ["anna", "newbie"]) assert.equal((how === "remove" ? await s.remove(who) : await s.leave(who)).status, 200);
    assert.deepEqual(s.members("t-owner"), ["owner"]);
    assert.equal((await s.context("anna")).teamId, "t-anna");
    const own = s.db.tables.teams.filter((t) => t.owner_id === "newbie");
    assert.equal(own.length, 1);
    assert.deepEqual(await s.context("newbie"), { userId: "newbie", teamId: own[0].id, role: "owner" });
    assert.equal(s.db.tables.teams.length, 3, "nobody else got a team");
  });
}

test("someone who is still in another team isn't given a new workspace when removed", async () => {
  const s = setup();
  s.db.tables.team_members.push(
    { id: "n1", team_id: "t-anna", user_id: "newbie", role: "member", joined_at: "2026-02-01" },
    { id: "n2", team_id: "t-owner", user_id: "newbie", role: "member", joined_at: "2026-03-01" },
  );
  assert.equal((await s.remove("newbie")).status, 200);
  // Their remaining workspace is currently on Creator. Membership survives the pause.
  assert.deepEqual(await s.context("newbie"), { status: 403 });
  s.db.tables.teams.find(t=>t.id==="t-anna").plan = "team";
  assert.deepEqual(await s.context("newbie"), { userId: "newbie", teamId: "t-anna", role: "member" });
  assert.equal(s.db.tables.teams.length, 2);
});

test("the owner can't leave or be removed", async () => {
  const s = setup();
  assert.equal((await s.leave("owner")).status, 400);
  assert.equal((await s.remove("owner")).status, 400);
  assert.deepEqual(s.members("t-owner"), ["owner"]);
});

// ── Signing up ───────────────────────────────────────────────────────────────

test("after sign-up, an invited person gets their own workspace and is told about the invite, not joined", async () => {
  const s = setup({ seed: { team_invites: [pending({ email: "newbie@example.test" })] } });
  const { body } = await s.afterSignup("newbie");
  assert.equal(body.is_new, true);
  assert.equal(body.pending_invites, 1);
  assert.deepEqual(s.members("t-owner"), ["owner"]);
  assert.equal(s.db.tables.team_invites[0].status, "pending");
  const again = await s.afterSignup("newbie");
  assert.equal(again.body.is_new, false);
  assert.equal(s.db.tables.teams.filter((t) => t.owner_id === "newbie").length, 1);
});

// ── The workspace everyone has ───────────────────────────────────────────────

test("a confirmed user without a workspace gets exactly one, however many requests arrive at once", async () => {
  // Second run: a database without the unique constraint on (team_id, user_id)
  for (const unique of [undefined, { teams: [["id"]], team_members: [["id"]] }]) {
    const s = setup({ unique });
    const all = await Promise.all([...Array(6).fill(0).map(() => s.context("newbie")), s.afterSignup("newbie")]);
    const own = s.db.tables.teams.filter((t) => t.owner_id === "newbie");
    assert.equal(own.length, 1);
    assert.deepEqual(s.db.tables.team_members.filter((m) => m.user_id === "newbie").map((m) => [m.team_id, m.role]), [[own[0].id, "owner"]]);
    for (const c of all.slice(0, 6)) assert.deepEqual(c, { userId: "newbie", teamId: own[0].id, role: "owner" });
    assert.match(own[0].id, /^[0-9a-f]{8}-[0-9a-f]{4}-8[0-9a-f]{3}-a[0-9a-f]{3}-[0-9a-f]{12}$/);
  }
});

test("someone who still owns a team is put back in it, the one with a running plan first", async () => {
  const s = setup();
  s.db.tables.teams.push(
    { id: "old", owner_id: "newbie", created_at: "2025-01-01", plan_status: null, stripe_subscription_id: null },
    { id: "paid", owner_id: "newbie", created_at: "2025-06-01", plan_status: "active", stripe_subscription_id: "sub_n" },
  );
  assert.equal((await s.context("newbie")).teamId, "paid");
  assert.equal(s.db.tables.teams.length, 4);
});

test("no workspace is made for an OAuth client, an unconfirmed user, or when the membership can't be read", async () => {
  const s = setup({ people: [OWNER, NEWBIE, person("ghost", { email_confirmed_at: null })] });
  assert.deepEqual(await s.context("newbie", { client_id: "c" }), { status: 401 });
  assert.equal((await s.afterSignup("newbie", { client_id: "c" })).status, 401);
  assert.deepEqual(await s.context("ghost"), { status: 403 });
  const from = s.db.client.from;
  s.db.client.from = (table) => {
    if (table !== "team_members") return from(table);
    const failing = new Proxy({}, { get: (_, p) => (p === "then" ? (ok) => ok({ data: null, error: { message: "timeout" } }) : () => failing) });
    return failing;
  };
  assert.deepEqual(await s.context("newbie"), { status: 500 });
  assert.equal(s.db.tables.teams.length, 2);
});

test("a paused member can reach their own membership without leaving or changing posts",async()=>{
  const posts=[{id:"scheduled",team_id:"t-owner",status:"scheduled",user_id:"anna"}];
  const s=setup({seed:{scheduled_posts:posts}});
  s.db.tables.team_members.push({id:"m3",team_id:"t-owner",user_id:"anna",role:"member",joined_at:"2026-12-01"});
  const owner=s.db.tables.teams.find(t=>t.id==="t-owner");
  owner.plan="creator";
  assert.equal((await s.context("anna")).status,403);
  const res=await s.list("anna");
  assert.equal(res.status,200);
  assert.deepEqual(res.body.currentTeam,{name:"Studio",role:"member"});
  assert.equal(res.body.ownPlanRunning,true);
  assert.deepEqual(s.members("t-owner"),["anna","owner"]);
  assert.deepEqual(s.db.tables.scheduled_posts,posts);
  owner.plan="team";
  assert.equal((await s.context("anna")).teamId,"t-owner");
  assert.deepEqual(s.db.tables.scheduled_posts,posts);
});
