// Run: node --test scripts/test-needs-reconnect.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { needsReconnect } from "../src/lib/needsReconnect.ts";
import { loadTs, nextServer, teamAuthAs, fakeDb } from "./harness.mjs";

const now = Date.parse("2026-12-25T12:00:00Z");
const day = 86_400_000;
const at = (ms) => new Date(now + ms).toISOString();

test("an expired long-lived token needs a reconnect; a short-lived one does not", () => {
  assert.equal(needsReconnect({ provider: "instagram", expiry: at(-1) }, now), true);
  assert.equal(needsReconnect({ provider: "instagram", expiry: at(day) }, now), false);
  for (const provider of ["x", "tiktok", "youtube"]) assert.equal(needsReconnect({ provider, expiry: at(-day) }, now), false, provider);
});

test("an owner who was told to reconnect sees it until the token is replaced", () => {
  assert.equal(needsReconnect({ provider: "bluesky", expiry: null, last_reconnect_email_at: at(-day) }, now), true);
  assert.equal(needsReconnect({ provider: "linkedin", expiry: at(30 * day), last_reconnect_email_at: at(-day) }, now), false);
  assert.equal(needsReconnect({ provider: "bluesky", expiry: null }, now), false);
});

test("the accounts list goes from the oldest connection to the newest, with only the public fields", async () => {
  const row = (id, created_at) => ({ id, provider: "pinterest", created_at, access_token: "SECRET", refresh_token: "SECRET" });
  const ids = async (rows) => {
    const db = fakeDb({ platform_accounts: () => ({ data: rows, error: null }) });
    const route = loadTs("src/app/api/platform-accounts/route.ts", { mocks: {
      "next/server": nextServer, "@/lib/supabaseAdmin": { supabaseAdmin: db }, "@/lib/googleRevoke": {},
      "@/lib/teamAuth": teamAuthAs({ teamId: "t", userId: "u", role: "owner" }) } });
    const { data } = await (await route.GET(new Request("https://clipdash.test/api/platform-accounts"))).json();
    const shown = ["id", "provider", "created_at", "updated_at", "expiry", "profile_name", "avatar_url", "label", "needs_reconnect", "own"];
    for (const a of data) assert.deepEqual(Object.keys(a).filter((k) => !shown.includes(k)), []);
    return data.map((a) => a.id);
  };
  assert.deepEqual(await ids([row("b", "2026-03-01"), row("c", "2026-01-01"), row("a", "2026-03-01")]), ["c", "a", "b"]);
  // Rows without a date still come in one fixed order
  assert.deepEqual(await ids([row("b", null), row("c", "2026-01-01"), row("a", undefined)]), ["a", "b", "c"]);
  assert.deepEqual(await ids([]), []);
  assert.deepEqual(await ids(null), []);
});

test("the accounts list says needs_reconnect and never returns tokens or page ids", async () => {
  const db = fakeDb({ platform_accounts: () => ({ data: [{ id: "a", provider: "facebook", expiry: "2020-01-01T00:00:00Z",
    page_id: "p", ig_user_id: "i", access_token: "SECRET", refresh_token: "SECRET", page_access_token: "SECRET", profile_name: "n" }], error: null }) });
  const route = loadTs("src/app/api/platform-accounts/route.ts", { mocks: {
    "next/server": nextServer, "@/lib/supabaseAdmin": { supabaseAdmin: db }, "@/lib/googleRevoke": {},
    "@/lib/teamAuth": teamAuthAs({ teamId: "t", userId: "u", role: "owner" }) } });
  const body = await (await route.GET(new Request("https://clipdash.test/api/platform-accounts"))).json();
  assert.equal(body.data[0].needs_reconnect, true);
  assert.doesNotMatch(JSON.stringify(body.data), /SECRET|_token|page_id|ig_user_id/);
});
