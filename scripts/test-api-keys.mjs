// Run: node --test scripts/test-api-keys.mjs
import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { makeDb, loadService, webActor, plain, T, U, A, NOW, HOUR, iso, ENV, id } from "./apiFixtures.mjs";
import { AI_CONSENT_VERSION, aiConsentText } from "../src/lib/aiConsent.ts";

const CONSENT = AI_CONSENT_VERSION;
const svc = (db, env) => loadService("src/lib/services/apiKeys.ts", db, env ? { env } : {});
let nextKey = 200;
const key = (over) => ({ id: id(nextKey++), team_id: T.team, user_id: U.me, name: "k", key_prefix: "cd_live_abcd",
  key_hash: crypto.randomUUID(), mode: "prepare", allowed_account_ids: null, expires_at: null, last_used_at: null, revoked_at: null,
  created_at: iso(NOW - HOUR), ...over });

test("generated keys are cd_live_ + 43 base64url chars and hashed with SHA-256", () => {
  const s = svc(makeDb());
  const a = s.generateApiKey(), b = s.generateApiKey();
  assert.match(a, /^cd_live_[A-Za-z0-9_-]{43}$/);
  assert.notEqual(a, b);
  assert.equal(s.hashApiKey(a), crypto.createHash("sha256").update(a).digest("hex"));
});

test("create stores only the hash and returns the key once", async () => {
  const db = makeDb();
  const out = plain(await svc(db).createApiKey(webActor(), { name: "My bot", mode: "auto", allowed_account_ids: [A.bsky], expires_in_days: 90, consent_version: CONSENT }));
  assert.match(out.key, /^cd_live_/);
  const row = db.tables.api_keys[0];
  assert.equal(row.key_hash, crypto.createHash("sha256").update(out.key).digest("hex"));
  assert.equal(row.key_prefix, out.key.slice(0, 12));
  assert.ok(!JSON.stringify(row).includes(out.key));
  assert.equal(row.expires_at, iso(NOW + 90 * 24 * HOUR));
  assert.deepEqual([row.team_id, row.user_id, row.mode], [T.team, U.me, "auto"]);
  assert.equal(out.api_key.key_hash, undefined);
  assert.deepEqual(db.tables.api_audit_log.map((x) => x.action), ["ai_consent", "key_created"]);
});

test("Creator allows 2 active keys; revoked and expired keys don't count; Team allows 10", async () => {
  const db = makeDb({ api_keys: [key({ key_hash: "h1" }), key({ key_hash: "h2" }), key({ key_hash: "h3", revoked_at: iso(NOW - HOUR) }), key({ key_hash: "h4", expires_at: iso(NOW - HOUR) })] });
  await assert.rejects(svc(db).createApiKey(webActor(), { name: "third", mode: "prepare", allowed_account_ids: null, expires_in_days: null, consent_version: CONSENT }),
    (e) => e.code === "too_many_keys" && /2 active keys/.test(e.message));
  db.tables.teams[0].plan = "team";
  await svc(db).createApiKey(webActor(), { name: "third", mode: "prepare", allowed_account_ids: null, expires_in_days: null, consent_version: CONSENT });
});

test("the allow-list may only name accounts this user connected in this team", async () => {
  for (const other of [A.mateBsky, A.foreignBsky]) {
    await assert.rejects(svc(makeDb()).createApiKey(webActor(), { name: "k", mode: "prepare", allowed_account_ids: [other], expires_in_days: 30, consent_version: CONSENT }),
      (e) => e.code === "account_not_allowed");
  }
});

test("creating a key needs the rollout flag", async () => {
  await assert.rejects(svc(makeDb(), { ...ENV, API_ACCESS_TEAM_IDS: "" }).createApiKey(webActor(), { name: "k", mode: "prepare", allowed_account_ids: null, expires_in_days: 30, consent_version: CONSENT }),
    (e) => e.code === "api_access_disabled");
});

test("keys never expire unless the user picks an expiry", async () => {
  const { CreateApiKeyBody } = loadService("src/lib/apiV1/schemas.ts", makeDb());
  const parsed = plain(CreateApiKeyBody.parse({ name: "Nightly bot", consent_version: CONSENT }));
  assert.deepEqual([parsed.expires_in_days, parsed.mode, parsed.allowed_account_ids], [null, "prepare", null]);
  const db = makeDb();
  await svc(db).createApiKey(webActor(), parsed);
  assert.equal(db.tables.api_keys[0].expires_at, null);
});

test("members list their own keys; owners and admins list the team's; no hashes ever", async () => {
  const db = makeDb({ api_keys: [key({ key_hash: "h1", user_id: U.me }), key({ key_hash: "h2", user_id: U.mate })] });
  const mine = plain(await svc(db).listApiKeys(webActor({ userId: U.mate, role: "member" })));
  assert.deepEqual(mine.keys.map((k) => k.user_id), [U.mate]);
  const all = plain(await svc(db).listApiKeys(webActor()));
  assert.equal(all.keys.length, 2);
  assert.ok(!JSON.stringify(all).includes("h1"));
  assert.deepEqual(all.accounts.map((a) => a.id).includes(A.mateBsky), false);
  assert.equal(all.limit, 2);
});

test("a member can't revoke or edit someone else's key; an owner can revoke it", async () => {
  const k = key({ key_hash: "h1", user_id: U.me });
  const db = makeDb({ api_keys: [k] });
  await assert.rejects(svc(db).revokeApiKey(webActor({ userId: U.mate, role: "member" }), k.id), (e) => e.code === "api_key_not_found");
  await assert.rejects(svc(db).updateApiKey(webActor({ userId: U.mate, role: "admin" }), k.id, { mode: "auto" }), (e) => e.code === "api_key_not_found");
  const mateKey = key({ key_hash: "h2", user_id: U.mate });
  db.tables.api_keys.push(mateKey);
  const out = await svc(db).revokeApiKey(webActor(), mateKey.id);
  assert.equal(out.revoked_at, iso(NOW));
  assert.equal(db.tables.api_audit_log.at(-1).action, "key_revoked");
});

test("revoking a key expires its pending upload tickets (releasing their storage) and nothing else", async () => {
  const k = key({ key_hash: "h1" });
  const other = key({ key_hash: "h2" });
  const t = (n, actor, status) => ({ id: id(n), team_id: T.team, user_id: U.me, actor, status, declared_size: 9, created_at: iso(NOW - HOUR) });
  const db = makeDb({ api_keys: [k, other], upload_tickets: [t(710, `key:${k.id}`, "pending"), t(711, `key:${k.id}`, "uploaded"), t(712, `key:${k.id}`, "completed"), t(713, `key:${other.id}`, "pending")] });
  await svc(db).revokeApiKey(webActor(), k.id);
  assert.deepEqual(db.tables.upload_tickets.map((r) => r.status), ["expired", "uploaded", "completed", "pending"]);
});

const revokeFixture = () => {
  const k = key({ key_hash: "h1" });
  const path = (n) => `${T.team}/api/${id(n)}.mp4`;
  const t = (n, status) => ({ id: id(n), team_id: T.team, user_id: U.me, actor: `key:${k.id}`, status, object_path: path(n), declared_size: 9, created_at: iso(NOW - HOUR) });
  const tickets = [t(730, "pending"), t(731, "pending"), t(732, "uploaded"), t(733, "completed")];
  const objects = Object.fromEntries(tickets.map((x) => [`clips/${x.object_path}`, { bytes: new Uint8Array([1, 2, 3]) }]));
  return { k, path, db: makeDb({ api_keys: [k], upload_tickets: tickets }, { objects }) };
};

test("revoking a key deletes the files of its pending tickets, and only those", async () => {
  const { k, path, db } = revokeFixture();
  await svc(db).revokeApiKey(webActor(), k.id);
  assert.deepEqual([...db.storage.removed].sort(), [`clips/${path(730)}`, `clips/${path(731)}`]);
  assert.deepEqual(db.tables.upload_tickets.map((r) => r.status), ["expired", "expired", "uploaded", "completed"]);
  assert.ok(db.storage.objects.has(`clips/${path(732)}`) && db.storage.objects.has(`clips/${path(733)}`));
});

test("a storage error while deleting those files still revokes the key", async () => {
  for (const failure of ["error", "throw"]) {
    const { k, db } = revokeFixture();
    db.client.storage.from = () => ({
      async remove() {
        if (failure === "throw") throw new Error("storage down");
        return { data: null, error: { message: "storage down" } };
      },
    });
    const out = await svc(db).revokeApiKey(webActor(), k.id);
    assert.equal(out.revoked_at, iso(NOW), failure);
    assert.equal(db.tables.api_keys[0].revoked_at, iso(NOW), failure);
  }
});

test("a create that loses the race for the last slot is deleted and refused, with no audit row", async () => {
  const db = makeDb({ api_keys: [key({ key_hash: "h1" })] });
  // Another request inserts its key between this request's count and its insert.
  const from = (table) => {
    const builder = db.client.from(table);
    if (table !== "api_keys") return builder;
    return new Proxy(builder, {
      get: (target, prop) => prop === "insert"
        ? (values) => { db.tables.api_keys.push(key({ key_hash: "racer" })); return target.insert(values); }
        : target[prop],
    });
  };
  const s = loadService("src/lib/services/apiKeys.ts", { ...db, client: { ...db.client, from } });
  await assert.rejects(s.createApiKey(webActor(), { name: "late", mode: "prepare", allowed_account_ids: null, expires_in_days: null, consent_version: CONSENT }),
    (e) => e.code === "too_many_keys");
  assert.deepEqual(db.tables.api_keys.map((k) => k.key_hash).sort(), ["h1", "racer"]);
  assert.equal(db.tables.api_audit_log.length, 0);
});

test("an empty allow-list is refused on create and on update; null means every account", async () => {
  const isEmptyListError = (e) => e.code === "validation_failed" && e.details.issues[0].path === "allowed_account_ids"
    && /null/.test(e.message) && /at least one account/.test(e.message);
  const db = makeDb();
  await assert.rejects(svc(db).createApiKey(webActor(), { name: "k", mode: "prepare", allowed_account_ids: [], expires_in_days: null, consent_version: CONSENT }), isEmptyListError);
  assert.equal(db.tables.api_keys.length, 0);
  const k = key({ key_hash: "h1", allowed_account_ids: [A.bsky] });
  db.tables.api_keys.push(k);
  await assert.rejects(svc(db).updateApiKey(webActor(), k.id, { allowed_account_ids: [] }), isEmptyListError);
  assert.deepEqual([...db.tables.api_keys[0].allowed_account_ids], [A.bsky]);
  const out = plain(await svc(db).updateApiKey(webActor(), k.id, { allowed_account_ids: null }));
  assert.equal(out.allowed_account_ids, null);
});

// ── Limits on creating and listing keys ──

test("a user can create at most 10 keys an hour; the limiter being down refuses", async () => {
  const db = makeDb();
  db.tables.teams[0].plan = "team";
  const s = svc(db);
  const make = (n) => s.createApiKey(webActor(), { name: `k${n}`, mode: "prepare", allowed_account_ids: null, expires_in_days: null, consent_version: CONSENT });
  // Revoke as we go so the team's active-key limit is never what refuses.
  for (let n = 0; n < 10; n++) { await make(n); db.tables.api_keys.at(-1).revoked_at = iso(NOW); }
  await assert.rejects(make(10), (e) => e.code === "rate_limited" && e.details.bucket === "key_create");
  assert.equal(db.tables.api_keys.length, 10);
  const counter = db.tables.api_rate_counters.find((r) => r.bucket === "key_create");
  assert.deepEqual([counter.actor, counter.count], [`user:${U.me}`, 10]);
  // Another user in the team has their own allowance.
  await svc(db).createApiKey(webActor({ userId: U.mate, role: "member" }), { name: "mate", mode: "prepare", allowed_account_ids: null, expires_in_days: null, consent_version: CONSENT });

  const down = makeDb();
  down.client.rpc = async () => ({ data: null, error: { code: "57P01", message: "down" } });
  await assert.rejects(svc(down).createApiKey(webActor(), { name: "k", mode: "prepare", allowed_account_ids: null, expires_in_days: null, consent_version: CONSENT }),
    (e) => e.code === "rate_limit_unavailable");
  assert.equal(down.tables.api_keys.length, 0);
});

test("the list shows every key that is not revoked, and only the 20 most recently revoked", async () => {
  const revoked = Array.from({ length: 25 }, (_, i) => key({ key_hash: `r${i}`, revoked_at: iso(NOW - (i + 1) * HOUR), created_at: iso(NOW - 100 * HOUR + i) }));
  const live = [key({ key_hash: "live1", created_at: iso(NOW - 200 * HOUR) }), key({ key_hash: "expired", expires_at: iso(NOW - HOUR), created_at: iso(NOW - 300 * HOUR) })];
  const db = makeDb({ api_keys: [...revoked, ...live] });
  const out = plain(await svc(db).listApiKeys(webActor()));
  const ids = out.keys.map((k) => k.id);
  assert.equal(ids.length, 22);
  for (const k of live) assert.ok(ids.includes(k.id));
  assert.deepEqual(revoked.slice(0, 20).map((k) => ids.includes(k.id)), Array(20).fill(true), "the 20 revoked most recently");
  assert.deepEqual(revoked.slice(20).map((k) => ids.includes(k.id)), Array(5).fill(false));
  const created = out.keys.map((k) => Date.parse(k.created_at));
  assert.deepEqual(created, [...created].sort((a, b) => b - a), "newest first");
});

test("creating a key records who agreed, when and to which text; without the current text there is no key", async () => {
  const { CreateApiKeyBody } = loadService("src/lib/apiV1/schemas.ts", makeDb());
  for (const consent of [{}, { consent_version: "2020-01-01" }, { consent_version: true }]) {
    const r = CreateApiKeyBody.safeParse({ name: "k", ...consent });
    assert.equal(r.success, false);
    assert.match(r.error.issues[0].message, /tick the box/);
  }
  const db = makeDb();
  const { api_key } = await svc(db).createApiKey(webActor(), { name: "k", mode: "prepare", allowed_account_ids: null, expires_in_days: null, consent_version: CONSENT });
  const row = db.tables.api_audit_log.find((x) => x.action === "ai_consent");
  assert.deepEqual([row.user_id, row.team_id, row.actor_kind, row.target_type, row.target_id, row.outcome, row.detail], [U.me, T.team, "web", "api_key", api_key.id, "ok", `text version ${CONSENT}`]);
});

test("when the agreement can't be recorded, the key is not created", async () => {
  const db = makeDb();
  const realFrom = db.client.from;
  db.client.from = (table) => {
    if (table !== "api_audit_log") return realFrom(table);
    return { insert: async () => ({ error: { code: "57014" } }) };
  };
  await assert.rejects(svc(db).createApiKey(webActor(), { name: "k", mode: "prepare", allowed_account_ids: null, expires_in_days: null, consent_version: CONSENT }), /audit write failed/);
  assert.equal(db.tables.api_keys.length, 0);
});

test("the consent text is the agreed wording, for a key and for a named app", () => {
  assert.equal(aiConsentText("Claude"), "I allow Claude to see the accounts I picked, my uploads and my posts, and to prepare posts for me. Claude handles this data under its own privacy policy. I can remove access at any time.");
  assert.match(aiConsentText(null), /^I allow the app that uses this key to see the accounts I picked, .* The app handles this data under its own privacy policy\. I can remove access at any time\.$/);
});
