// Run: node --test scripts/test-team-auth.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { loadModule, fakeDb, nextServer } from "./harness.mjs";
import * as jwtClaims from "../src/lib/jwtClaims.ts";

const jwt = (payload) => `e30.${Buffer.from(JSON.stringify(payload)).toString("base64url")}.sig`;

async function contextFor(token) {
  const db = fakeDb({ team_members: () => ({ data: { team_id: "t", role: "owner" }, error: null }) });
  db.auth.getUser = async () => ({ data: { user: { id: "u" } }, error: null });
  const { exports } = loadModule("src/lib/teamAuth.ts", { "next/server": nextServer, "@/lib/supabaseAdmin": { supabaseAdmin: db }, "@/lib/jwtClaims": jwtClaims });
  return exports.getTeamContext(new Request("https://clipdash.test/api/x", { headers: { authorization: `Bearer ${token}` } }));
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
  const route = loadModule("src/app/api/auth/after-signup/route.ts",
    { "next/server": nextServer, "@/lib/supabaseAdmin": { supabaseAdmin: db }, "@/lib/jwtClaims": jwtClaims });
  const res = await route.exports.POST(new Request("https://x", { method: "POST",
    headers: { authorization: `Bearer ${jwt({ sub: "u", client_id: "c" })}` } }));
  assert.equal(res.status, 401);
  assert.deepEqual(await res.json(), { ok: false, error: "This sign-in can't be used here." });
  assert.equal(db.queries.length, 0);
});

test("requireUserIdFromRequest refuses an OAuth-client token", async () => {
  const getUser = async () => ({ data: { user: { id: "u" } }, error: null });
  const mod = loadModule("src/lib/supabaseServer.ts",
    { "@supabase/supabase-js": { createClient: () => ({ auth: { getUser } }) }, "@/lib/jwtClaims": jwtClaims },
    { env: { SUPABASE_URL: "https://db.invalid", SUPABASE_SERVICE_ROLE_KEY: "k" } });
  const out = await mod.exports.requireUserIdFromRequest(new Request("https://x",
    { headers: { authorization: `Bearer ${jwt({ sub: "u", client_id: "c" })}` } }));
  assert.deepEqual({ ...out }, { ok: false, status: 401, error: "This sign-in can't be used here." });
  const ok = await mod.exports.requireUserIdFromRequest(new Request("https://x",
    { headers: { authorization: `Bearer ${jwt({ sub: "u" })}` } }));
  assert.equal(ok.ok, true);
});

const API_KEY = `cd_live_${"A".repeat(43)}`;
const API_KEY_REFUSED = { ok: false, error: "API keys work only on /api/v1. Sign in to use the website." };

test("after-signup refuses an API key without sending it to Supabase Auth", async () => {
  const db = fakeDb({});
  db.auth.getUser = async () => { throw new Error("must not be called"); };
  const route = loadModule("src/app/api/auth/after-signup/route.ts",
    { "next/server": nextServer, "@/lib/supabaseAdmin": { supabaseAdmin: db }, "@/lib/jwtClaims": jwtClaims });
  const res = await route.exports.POST(new Request("https://x", { method: "POST", headers: { authorization: `Bearer ${API_KEY}` } }));
  assert.equal(res.status, 401);
  assert.deepEqual(await res.json(), API_KEY_REFUSED);
  assert.equal(db.queries.length, 0);
});

test("requireUserIdFromRequest refuses an API key without sending it to Supabase Auth", async () => {
  const getUser = async () => { throw new Error("must not be called"); };
  const mod = loadModule("src/lib/supabaseServer.ts",
    { "@supabase/supabase-js": { createClient: () => ({ auth: { getUser } }) }, "@/lib/jwtClaims": jwtClaims },
    { env: { SUPABASE_URL: "https://db.invalid", SUPABASE_SERVICE_ROLE_KEY: "k" } });
  const out = await mod.exports.requireUserIdFromRequest(new Request("https://x", { headers: { authorization: `Bearer ${API_KEY}` } }));
  assert.deepEqual({ ...out }, { ok: false, status: 401, error: API_KEY_REFUSED.error });
});

test("getTeamContext refuses an API key with the same message", async () => {
  const r = await contextFor(API_KEY);
  assert.equal(r.ok, false);
  assert.equal(r.error.status, 401);
  assert.deepEqual(await r.error.json(), API_KEY_REFUSED);
});
