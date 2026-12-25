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
