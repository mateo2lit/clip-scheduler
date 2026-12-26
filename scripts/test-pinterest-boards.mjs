// Run: node --test scripts/test-pinterest-boards.mjs
// The board picker shows all boards of the Pinterest account the post goes to.
import test from "node:test";
import assert from "node:assert/strict";
import { fakeSupabase } from "./fakeSupabase.mjs";
import { loadModule, nextServer, teamAuthAs } from "./harness.mjs";

const plain = (v) => JSON.parse(JSON.stringify(v));
const ACCOUNTS = [
  { id: "b-newer", team_id: "t1", provider: "pinterest", access_token: "tok-newer", created_at: "2026-05-01" },
  { id: "c-first", team_id: "t1", provider: "pinterest", access_token: "tok-first", created_at: "2026-04-01" },
  { id: "a-other-team", team_id: "t2", provider: "pinterest", access_token: "tok-other", created_at: "2026-01-01" },
  { id: "yt", team_id: "t1", provider: "youtube", access_token: "tok-yt", created_at: "2026-01-01" },
];
const page = (from, n, bookmark) => ({ body: { items: Array.from({ length: n }, (_, i) => ({ id: from + i, name: `Board ${from + i}`, privacy: "PUBLIC" })), bookmark } });

async function get(query, network, { route = "boards", accounts = ACCOUNTS } = {}) {
  const lib = loadModule("src/lib/pinterestBoards.ts", {}, { network });
  const { exports } = loadModule(`src/app/api/pinterest/${route}/route.ts`, {
    "next/server": nextServer,
    "@/lib/supabaseAdmin": { supabaseAdmin: fakeSupabase({ platform_accounts: accounts }).client },
    "@/lib/teamAuth": teamAuthAs({ userId: "u", teamId: "t1", role: "owner" }),
    "@/lib/pinterestBoards": lib.exports,
  });
  const res = await exports.GET(new Request(`https://clipdash.test/api/pinterest/${route}${query}`));
  return { status: res.status, body: plain(await res.json()), requests: lib.requests };
}
const tokenOf = (r) => r.options.headers.Authorization;

test("boards come from the requested account", async () => {
  const r = await get("?accountId=b-newer", [page(1, 2)]);
  assert.equal(tokenOf(r.requests[0]), "Bearer tok-newer");
  assert.deepEqual(r.body, { ok: true, boards: [{ id: "1", name: "Board 1" }, { id: "2", name: "Board 2" }], account_id: "b-newer", truncated: false });
});

test("without an account id, always the account that was connected first", async () => {
  for (const accounts of [ACCOUNTS, [...ACCOUNTS].reverse()]) {
    const r = await get("", [page(1, 1)], { accounts });
    assert.equal(r.body.account_id, "c-first");
    assert.equal(tokenOf(r.requests[0]), "Bearer tok-first");
  }
});

test("only the team's own Pinterest accounts are accepted", async () => {
  for (const id of ["a-other-team", "yt", "nope"]) {
    const r = await get(`?accountId=${id}`, []);
    assert.equal(r.status, 404, id);
    assert.equal(r.requests.length, 0);
  }
});

test("every page is read, up to a cap that is reported", async () => {
  const all = await get("", [page(1, 250, "m1"), page(251, 30, null)]);
  assert.equal(all.body.boards.length, 280);
  assert.equal(all.body.truncated, false);
  assert.equal(all.requests[1].url.searchParams.get("bookmark"), "m1");
  const many = await get("", [1, 2, 3, 4].map((n) => page(n * 1000, 250, `m${n}`)));
  assert.equal(many.body.boards.length, 1000);
  assert.equal(many.body.truncated, true);
});

test("a later page failing keeps the boards already read", async () => {
  const r = await get("", [page(1, 250, "m1"), { status: 500 }]);
  assert.equal(r.body.boards.length, 250);
  assert.equal(r.body.truncated, true);
});

test("an expired login is told apart from an account without boards", async () => {
  const expired = await get("", [{ status: 401, body: { message: "Authentication failed." } }]);
  assert.equal(expired.status, 502);
  assert.equal(expired.body.code, "reconnect");
  assert.match(expired.body.error, /Reconnect Pinterest in Settings/);
  assert.equal((await get("", [{ status: 500 }])).body.code, "unavailable");
  assert.deepEqual((await get("", [page(1, 0, null)])).body.boards, []);
});

test("sections use the same account rule and also follow pages", async () => {
  const r = await get("?boardId=77&accountId=b-newer", [page(1, 1, "m"), page(2, 1)], { route: "board-sections" });
  assert.equal(r.requests[0].url.pathname, "/v5/boards/77/sections");
  assert.equal(tokenOf(r.requests[0]), "Bearer tok-newer");
  assert.equal(r.body.sections.length, 2);
  assert.equal((await get("?boardId=77", [page(1, 1)], { route: "board-sections" })).body.account_id, "c-first");
  assert.equal((await get("?boardId=x", [], { route: "board-sections" })).status, 400);
});
