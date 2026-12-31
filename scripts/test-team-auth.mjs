// Run: node --test scripts/test-team-auth.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { loadTs, fakeDb, nextServer } from "./harness.mjs";
import * as jwtClaims from "../src/lib/jwtClaims.ts";

const jwt = (payload) => `e30.${Buffer.from(JSON.stringify(payload)).toString("base64url")}.sig`;

async function contextFor(token) {
  const db = fakeDb({ team_members: () => ({ data: { team_id: "t", role: "owner" }, error: null }) });
  db.auth.getUser = async () => ({ data: { user: { id: "u" } }, error: null });
  const { getTeamContext } = loadTs("src/lib/teamAuth.ts", { mocks: { "next/server": nextServer, "@/lib/supabaseAdmin": { supabaseAdmin: db } } });
  return getTeamContext(new Request("https://clipdash.test/api/x", { headers: { authorization: `Bearer ${token}` } }));
}

test("a website session token works as before", async () => {
  const r = await contextFor(jwt({ sub: "u", aud: "authenticated", role: "authenticated" }));
  assert.equal(r.ok, true);
  assert.deepEqual({ ...r.ctx }, { userId: "u", teamId: "t", role: "owner" });
});

test("a token issued to an OAuth client is refused, even with client_id null", async () => {
  for (const payload of [{ sub: "u", client_id: "c-123" }, { sub: "u", client_id: null }]) {
    const r = await contextFor(jwt(payload));
    assert.equal(r.ok, false);
    assert.equal(r.error.status, 401);
    assert.deepEqual(await r.error.json(), { ok: false, error: "This sign-in can't be used here." });
  }
});

test("a token whose payload can't be read is refused", async () => {
  const r = await contextFor("e30.%%%not-base64%%%.sig");
  assert.equal(r.ok, false);
  assert.equal(r.error.status, 401);
});

test("hasClientIdClaim reads the payload only", () => {
  assert.equal(jwtClaims.hasClientIdClaim(jwt({ sub: "u" })), false);
  assert.equal(jwtClaims.hasClientIdClaim(jwt({ sub: "u", client_id: "c" })), true);
  assert.equal(jwtClaims.hasClientIdClaim("garbage"), true);
});

test("after-signup refuses an OAuth-client token before touching any team table", async () => {
  const db = fakeDb({});
  db.auth.getUser = async () => ({ data: { user: { id: "u", email: "user@example.invalid" } }, error: null });
  const route = loadTs("src/app/api/auth/after-signup/route.ts",
    { mocks: { "next/server": nextServer, "@/lib/supabaseAdmin": { supabaseAdmin: db } } });
  const res = await route.POST(new Request("https://x", { method: "POST",
    headers: { authorization: `Bearer ${jwt({ sub: "u", client_id: "c" })}` } }));
  assert.equal(res.status, 401);
  assert.deepEqual(await res.json(), { ok: false, error: "This sign-in can't be used here." });
  assert.equal(db.queries.length, 0);
});

const API_KEY = `cd_live_${"A".repeat(43)}`;
const API_KEY_REFUSED = { ok: false, error: "API keys work only on /api/v1. Sign in to use the website." };

test("after-signup refuses an API key without sending it to Supabase Auth", async () => {
  const db = fakeDb({});
  db.auth.getUser = async () => { throw new Error("must not be called"); };
  const route = loadTs("src/app/api/auth/after-signup/route.ts",
    { mocks: { "next/server": nextServer, "@/lib/supabaseAdmin": { supabaseAdmin: db } } });
  const res = await route.POST(new Request("https://x", { method: "POST", headers: { authorization: `Bearer ${API_KEY}` } }));
  assert.equal(res.status, 401);
  assert.deepEqual(await res.json(), API_KEY_REFUSED);
  assert.equal(db.queries.length, 0);
});

test("getTeamContext refuses an API key with the same message", async () => {
  const r = await contextFor(API_KEY);
  assert.equal(r.ok, false);
  assert.equal(r.error.status, 401);
  assert.deepEqual(await r.error.json(), API_KEY_REFUSED);
});

test("a downgrade pauses both extra roles, keeps the owner and automatically restores the seats",async()=>{
  const plan={plan:"team",plan_status:"active"};
  let role="admin";
  const db = fakeDb({
    team_members:()=>({data:{team_id:"t",role},error:null}),
    teams:()=>({data:plan,error:null}),
  });
  db.auth.getUser=async()=>({data:{user:{id:"u"}}});
  const {getTeamContext}=loadTs("src/lib/teamAuth.ts",{mocks:{"next/server":nextServer,"@/lib/supabaseAdmin":{supabaseAdmin:db}}});
  const req=new Request("https://clipdash.test/api/x",{headers:{authorization:"Bearer "+jwt({sub:"u"})}});
  for(role of ["admin","member"]){
    plan.plan="team";plan.plan_status="active";
    assert.equal((await getTeamContext(req)).ok,true);
    plan.plan="creator";
    const result=await getTeamContext(req);
    assert.equal(result.error.status,403);
    assert.equal((await result.error.json()).code,"team_paused");
    assert.equal((await getTeamContext(req,{leaving:true})).ok,true);
    plan.plan="team";plan.plan_status="canceled";
    assert.equal((await getTeamContext(req)).ok,false);
    plan.plan_status="trialing";
    assert.equal((await getTeamContext(req)).ok,true);
  }
  role="owner";plan.plan="creator";
  assert.equal((await getTeamContext(req)).ok,true);
});

test("only a paused workspace opens the paused page, and callers can still read the reply",async()=>{
  const {leaveWhenPaused}=await import("../src/lib/teamMe.ts");
  const opened=[];
  globalThis.window={location:{replace:(url)=>opened.push(url)}};
  try {
    for(const [body,status] of [[{ok:true},200],[{ok:false,error:"Team plan only"},403],["busy",403]]){
      assert.deepEqual(await (await leaveWhenPaused(Response.json(body,{status}))).json(),body);
    }
    assert.deepEqual(opened,[]);
    const reply=await leaveWhenPaused(Response.json({code:"team_paused"},{status:403}));
    assert.deepEqual(opened,["/dashboard/paused"]);
    assert.equal((await reply.json()).code,"team_paused");
  } finally {delete globalThis.window;}
});
