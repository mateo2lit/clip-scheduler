// Run: node --test scripts/test-account-names.mjs
// Renaming an account keeps what the platform calls it.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { callRoute, root, teamAuthAs } from "./harness.mjs";
import { makeDb, loadService, testActor, plain, T, U, A, ENV } from "./apiFixtures.mjs";

const route = (db, role = "owner") => loadService("src/app/api/platform-accounts/route.ts", db, { mocks: {
  "@/lib/teamAuth": teamAuthAs({ userId: U.me, teamId: T.team, role }), "@/lib/platformRevoke": { revokeAccounts: async () => {} } } });
const account = (db, aid) => db.tables.platform_accounts.find((a) => a.id === aid);
const rename = (db, body, role) => callRoute(route(db, role).PATCH, { method: "PATCH", body });

test("renaming an account saves only the label; the platform's own name stays", async () => {
  const db = makeDb();
  Object.assign(account(db, A.pin), { profile_name: "jane_real_name", label: "jane_real_name" });
  assert.equal((await rename(db, { id: A.pin, label: "  Recipes " })).status, 200);
  assert.deepEqual([account(db, A.pin).label, account(db, A.pin).profile_name], ["Recipes", "jane_real_name"]);
  // The app is told the typed label now, and never the platform's name.
  const accounts = loadService("src/lib/services/accounts.ts", db, { env: { ...ENV, API_PREVIEW_TEAM_IDS: T.team } });
  const mine = plain(await accounts.listAccounts(testActor())).find((a) => a.id === A.pin);
  assert.deepEqual([mine.display_name, mine.label], ["Recipes", "Recipes"]);
  // A page loaded before this change still sends the old key; an empty name goes back to the platform's.
  assert.equal((await rename(db, { id: A.pin, profile_name: "Old page" })).status, 200);
  assert.deepEqual([account(db, A.pin).label, account(db, A.pin).profile_name], ["Old page", "jane_real_name"]);
  await rename(db, { id: A.pin, label: " " });
  assert.deepEqual([account(db, A.pin).label, account(db, A.pin).profile_name], [null, "jane_real_name"]);
});

test("a rename without a name or by a member is refused, and another team's account is untouched", async () => {
  const db = makeDb();
  assert.equal((await rename(db, { id: A.pin })).status, 400);
  assert.equal((await rename(db, { id: A.pin, label: "x" }, "member")).status, 403);
  await rename(db, { id: A.foreignBsky, label: "x" });
  assert.equal(account(db, A.foreignBsky).label, null);
});

test("the website shows the person's own label first, everywhere it names an account", () => {
  for (const file of ["src/lib/accountNames.ts", "src/app/posted/page.tsx", "src/app/uploads/page.tsx", "src/app/api/comments/route.ts", "src/app/api/analytics/metrics/route.ts"]) {
    const source = fs.readFileSync(path.join(root, file), "utf8");
    assert.match(source, /\.label \|\| \w+\.profile_name/, file);
    assert.doesNotMatch(source, /profile_name \|\| \w+\.label/, file);
  }
});
