// Run: node --test scripts/test-bluesky-connect.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { cleanBlueskyHandle } from "../src/lib/blueskyHandle.ts";
import { loadModule, fakeDb, nextServer, teamAuthAs } from "./harness.mjs";

test("a handle is accepted the way people type and paste it", () => {
  for (const typed of ["name.bsky.social", "@name.bsky.social", " @name.bsky.social ", "\u202a@name.bsky.social\u202c",
    "https://bsky.app/profile/name.bsky.social", "bsky.app/profile/name.bsky.social/", "https://bsky.app/profile/name.bsky.social?x=1"]) {
    assert.equal(cleanBlueskyHandle(typed), "name.bsky.social", JSON.stringify(typed));
  }
  assert.equal(cleanBlueskyHandle("me@example.com"), "me@example.com", "an email address still works");
  assert.equal(cleanBlueskyHandle(undefined), "");
});

async function connect({ role = "owner", login = async () => ({ did: "did:1", handle: "name.bsky.social", accessJwt: "a", refreshJwt: "r" }), body = { handle: "@name.bsky.social", appPassword: " pw " } } = {}) {
  const db = fakeDb({ platform_accounts: () => ({ data: null, error: null }) });
  const logins = [];
  const route = loadModule("src/app/api/auth/bluesky/connect/route.ts", {
    "next/server": nextServer, "@/lib/supabaseAdmin": { supabaseAdmin: db }, "@/lib/blueskyHandle": { cleanBlueskyHandle },
    "@/lib/teamAuth": teamAuthAs({ userId: "u", teamId: "t", role }),
    "@/lib/blueskyUpload": { blueskyLogin: (...args) => { logins.push(args); return login(); } },
  }, { network: [{ body: { avatar: "https://cdn.bsky.app/a" } }] });
  const res = await route.exports.POST(new Request("https://x", { method: "POST", body: JSON.stringify(body) }));
  return { status: res.status, body: await res.json(), logins, saved: db.queries.length > 0 };
}

test("login gets the plain handle and the account is saved", async () => {
  const out = await connect();
  assert.equal(out.status, 200);
  assert.deepEqual(out.logins, [["name.bsky.social", "pw"]]);
  assert.equal(out.saved, true);
});

test("only owners and admins can connect Bluesky, like every other platform", async () => {
  const out = await connect({ role: "member" });
  assert.equal(out.status, 403);
  assert.deepEqual(out.logins, []);
  assert.equal((await connect({ role: "admin" })).status, 200);
});

test("a refused login says what to check, without the raw answer; an outage says to wait", async () => {
  const refused = await connect({ login: async () => { throw new Error('Bluesky login failed: 401 {"error":"AuthenticationRequired"}'); } });
  assert.equal(refused.status, 400);
  assert.match(refused.body.error, /Check your handle .* app password/);
  assert.doesNotMatch(refused.body.error, /401|\{/);
  const down = await connect({ login: async () => { throw new Error("Bluesky login failed: 503 upstream"); } });
  assert.equal(down.status, 502);
  assert.match(down.body.error, /try again/);
  assert.equal(down.saved, false);
});

test("missing or non-text fields are refused", async () => {
  for (const body of [{}, { handle: "a" }, { handle: 5, appPassword: 5 }, null]) assert.equal((await connect({ body })).status, 400);
});
