// Run: node --test scripts/test-approval-email.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { loadTs, teamAuthAs } from "./harness.mjs";
import { makeDb, loadService, emailMock, plain, T, U, A, UP, NOW, HOUR, iso, id } from "./apiFixtures.mjs";

const G = id(1000);
/** Like emailMock, but every sender reports the message as accepted (sendApprovalNeededEmail returns a boolean). */
function okEmails() {
  const m = emailMock();
  return { sent: m.sent, module: new Proxy({}, { get: (_, name) => (typeof name === "string" ? async (...args) => { await m.module[name](...args); return true; } : undefined) }) };
}
const approvals = (db, emails = okEmails()) => loadService("src/lib/services/approvals.ts", db, { emails });
const pending = (n, over = {}) => ({ id: id(1000 + n), group_id: G, team_id: T.team, user_id: U.me, platform_account_id: A.ig, provider: "instagram",
  upload_id: UP.ready, title: "My <b>clip</b>", description: "Hi", status: "pending_approval", pending_since: iso(NOW), approval_email_sent_at: null,
  scheduled_for: iso(NOW + HOUR), created_at: iso(NOW), ...over });

test("one email per group, to the user who connected the accounts, with the approval link and no caption text", async () => {
  const db = makeDb({ scheduled_posts: [pending(1), pending(2, { provider: "x", platform_account_id: A.x1, scheduled_for: null })] });
  const emails = okEmails();
  const s = loadService("src/lib/services/approvals.ts", db, { emails });
  assert.equal(await s.notifyApprovalNeeded(G, "My bot"), true);
  assert.equal(await s.notifyApprovalNeeded(G, "My bot"), false);
  assert.equal(emails.sent.length, 1);
  const [to, args] = emails.sent[0].args;
  assert.equal(emails.sent[0].name, "sendApprovalNeededEmail");
  assert.equal(to, "owner@example.test");
  assert.deepEqual(plain(args), {
    count: 2,
    platforms: ["instagram", "x"],
    targets: [
      { platform: "instagram", account: `instagram ${A.ig.slice(-2)}`, scheduledFor: iso(NOW + HOUR) },
      { platform: "x", account: `x ${A.x1.slice(-2)}`, scheduledFor: null },
    ],
    approvalUrl: `https://clipdash.test/approve/${G}`,
    keyName: "My bot",
  });
  assert.doesNotMatch(JSON.stringify(args), /clip<|Hi/);
  assert.ok(db.tables.scheduled_posts.every((r) => r.approval_email_sent_at === iso(NOW)));
});

test("again after 30 minutes; never when opted out; at most 20 a day", async () => {
  const db = makeDb({ scheduled_posts: [pending(1, { approval_email_sent_at: iso(NOW - 31 * 60_000) })] });
  assert.equal(await approvals(db).notifyApprovalNeeded(G, null), true);
  const recent = makeDb({ scheduled_posts: [pending(1, { approval_email_sent_at: iso(NOW - 29 * 60_000) })] });
  assert.equal(await approvals(recent).notifyApprovalNeeded(G, null), false);
  const off = makeDb({ scheduled_posts: [pending(1)], notification_preferences: [{ user_id: U.me, team_id: T.team, notify_approval_needed: false }] });
  assert.equal(await approvals(off).notifyApprovalNeeded(G, null), false);
  assert.equal(off.tables.scheduled_posts[0].approval_email_sent_at, null);
  const busy = makeDb({ scheduled_posts: [pending(1)] });
  await busy.client.rpc("api_rate_hit", { p_actor: `user:${U.me}`, p_bucket: "approval_email", p_window_seconds: 86400, p_max: 20, p_cost: 20 });
  assert.equal(await approvals(busy).notifyApprovalNeeded(G, null), false);
});

test("only pending rows are claimed, each by the person who connected its account (not the row's user_id), and a failure never throws", async () => {
  const db = makeDb({ scheduled_posts: [
    pending(1, { status: "scheduled" }),
    pending(2, { user_id: U.mate }), // the owner's Instagram account, made by a teammate
    pending(3, { provider: "bluesky", platform_account_id: A.mateBsky }), // the teammate's account, made by the owner
  ] });
  const emails = okEmails();
  assert.equal(await loadService("src/lib/services/approvals.ts", db, { emails }).notifyApprovalNeeded(G, null), true);
  const byTo = Object.fromEntries(emails.sent.map((m) => [m.args[0], plain(m.args[1])]));
  assert.deepEqual(Object.keys(byTo).sort(), ["mate@example.test", "owner@example.test"]);
  assert.deepEqual(byTo["owner@example.test"].targets, [{ platform: "instagram", account: `instagram ${A.ig.slice(-2)}`, scheduledFor: iso(NOW + HOUR) }]);
  assert.deepEqual(byTo["mate@example.test"].targets, [{ platform: "bluesky", account: `bluesky ${A.mateBsky.slice(-2)}`, scheduledFor: iso(NOW + HOUR) }]);
  assert.deepEqual(db.tables.scheduled_posts.map((r) => r.approval_email_sent_at), [null, iso(NOW), iso(NOW)]);

  const broken = makeDb({ scheduled_posts: [pending(1)] });
  const throwing = { module: { sendApprovalNeededEmail: async () => { throw new Error("smtp down"); } }, sent: [] };
  assert.equal(await loadService("src/lib/services/approvals.ts", broken, { emails: throwing }).notifyApprovalNeeded(G, null), false);
});

test("rows on another team's account or on no account are never emailed or claimed", async () => {
  const db = makeDb({ scheduled_posts: [pending(1, { provider: "bluesky", platform_account_id: A.foreignBsky }), pending(2, { platform_account_id: null })] });
  const emails = okEmails();
  assert.equal(await loadService("src/lib/services/approvals.ts", db, { emails }).notifyApprovalNeeded(G, null), false);
  assert.equal(emails.sent.length, 0);
  assert.ok(db.tables.scheduled_posts.every((r) => r.approval_email_sent_at === null));
});

test("one connector opted out: the other still gets theirs", async () => {
  const db = makeDb({
    scheduled_posts: [pending(1), pending(2, { provider: "bluesky", platform_account_id: A.mateBsky })],
    notification_preferences: [{ user_id: U.me, team_id: T.team, notify_approval_needed: false }],
  });
  const emails = okEmails();
  assert.equal(await loadService("src/lib/services/approvals.ts", db, { emails }).notifyApprovalNeeded(G, null), true);
  assert.deepEqual(emails.sent.map((m) => m.args[0]), ["mate@example.test"]);
  assert.deepEqual(db.tables.scheduled_posts.map((r) => r.approval_email_sent_at), [null, iso(NOW)]);
});

/** The real email module over a Resend stand-in; `answer` is what emails.send resolves to (or throws). */
function loadEmail({ key = "re_test", answer = { data: { id: "email_1" }, error: null } } = {}) {
  const sent = [];
  const env = { NEXT_PUBLIC_APP_URL: "https://clipdash.test", ...(key ? { RESEND_API_KEY: key } : {}) };
  const email = loadTs("src/lib/email.ts", { env,
    mocks: { resend: { Resend: class { constructor() { this.emails = { send: async (m) => { sent.push(m); if (answer instanceof Error) throw answer; return answer; } }; } } } } });
  return { email, sent };
}

test("the email escapes names, lists accounts and times, and links to the approval page", async () => {
  const { email, sent } = loadEmail();
  await email.sendApprovalNeededEmail("owner@example.test", {
    count: 2,
    platforms: ["instagram", "x"],
    targets: [
      { platform: "instagram", account: "<b>Main</b>", scheduledFor: "2026-12-10T15:30:00.000Z" },
      { platform: "x", account: "Alt", scheduledFor: null },
    ],
    approvalUrl: "https://clipdash.test/approve/g1",
    keyName: "My <bot>",
  });
  assert.equal(sent[0].subject, "A post is waiting for your approval");
  assert.match(sent[0].html, /href="https:\/\/clipdash\.test\/approve\/g1"/);
  assert.match(sent[0].html, /&lt;b&gt;Main&lt;\/b&gt;/);
  assert.match(sent[0].html, /My &lt;bot&gt;/);
  assert.doesNotMatch(sent[0].html, /<b>Main|<bot>/);
  assert.match(sent[0].html, /Instagram and X/);
  assert.match(sent[0].html, /Dec 10.*3:30\s?PM UTC/);
  assert.match(sent[0].html, /as soon as you approve/);
  assert.match(sent[0].text, /https:\/\/clipdash\.test\/approve\/g1/);
  assert.doesNotMatch(sent[0].html + sent[0].text, /plan|pric|upgrade|billing/i);
});

test("the email without a key name leaves the key clause out", async () => {
  const { email, sent } = loadEmail();
  await email.sendApprovalNeededEmail("owner@example.test", {
    count: 1, platforms: ["youtube"], targets: [{ platform: "youtube", account: "Chan", scheduledFor: null }],
    approvalUrl: "https://clipdash.test/approve/g2", keyName: null,
  });
  assert.doesNotMatch(sent[0].html, /API key &quot;|API key "/);
  assert.match(sent[0].html, /1 post was prepared for YouTube/);
});

const prefsRoute = (db) =>
  loadService("src/app/api/notifications/preferences/route.ts", db, { mocks: { "@/lib/teamAuth": teamAuthAs({ userId: U.me, teamId: T.team, role: "owner" }) } });
const prefsReq = (body) =>
  new Request("https://clipdash.test/api/notifications/preferences", body ? { method: "PUT", body: JSON.stringify(body) } : undefined);

test("preferences: the new switch reads as on and can be turned off", async () => {
  const db = makeDb();
  const route = prefsRoute(db);
  const got = await (await route.GET(prefsReq())).json();
  assert.equal(got.preferences.notify_approval_needed, true);
  const put = await (await route.PUT(prefsReq({ notify_approval_needed: false }))).json();
  assert.equal(put.preferences.notify_approval_needed, false);
  assert.equal(db.tables.notification_preferences[0].notify_approval_needed, false);
});

test("preferences never name the new column unless the request sets it (safe before the migration)", async () => {
  // The GET's default row and a PUT of another switch leave the column out.
  const db = makeDb();
  const route = prefsRoute(db);
  await route.GET(prefsReq());
  await route.PUT(prefsReq({ notify_reconnect: false }));
  assert.ok(!Object.hasOwn(db.tables.notification_preferences[0], "notify_approval_needed"));
  // A first save that is another switch inserts without it; reads still say "on".
  const fresh = makeDb();
  const put = await (await prefsRoute(fresh).PUT(prefsReq({ notify_post_success: false }))).json();
  assert.ok(!Object.hasOwn(fresh.tables.notification_preferences[0], "notify_approval_needed"));
  assert.equal(put.preferences.notify_approval_needed, true);
  // A first save of this switch inserts it.
  const first = makeDb();
  await prefsRoute(first).PUT(prefsReq({ notify_approval_needed: false }));
  assert.equal(first.tables.notification_preferences[0].notify_approval_needed, false);
});

// ---- Fix round 1: a failed send is not a send ----

const approvalArgs = { count: 1, platforms: ["x"], targets: [{ platform: "x", account: "Alt", scheduledFor: null }], approvalUrl: "https://clipdash.test/approve/g", keyName: null };

test("sendApprovalNeededEmail is true only when Resend accepts the message", async () => {
  assert.equal(await loadEmail().email.sendApprovalNeededEmail("a@example.test", approvalArgs), true);
  assert.equal(await loadEmail({ answer: { data: null, error: { name: "validation_error", message: "bad" } } }).email.sendApprovalNeededEmail("a@example.test", approvalArgs), false);
  assert.equal(await loadEmail({ answer: new Error("network") }).email.sendApprovalNeededEmail("a@example.test", approvalArgs), false);
  const unset = loadEmail({ key: null });
  assert.equal(await unset.email.sendApprovalNeededEmail("a@example.test", approvalArgs), false);
  assert.equal(unset.sent.length, 0);
});

const withRealEmail = (opts) => ({ module: loadEmail(opts).email, sent: [] });
const rateHits = (db) => db.calls.filter((c) => c.table === "rpc:api_rate_hit").length;

test("a refused or impossible send releases the claim, so the next call can email", async () => {
  for (const opts of [{ answer: { data: null, error: { name: "rate_limit_exceeded", message: "slow down" } } }, { key: null }]) {
    const db = makeDb({ scheduled_posts: [pending(1), pending(2, { provider: "x", platform_account_id: A.x1 })] });
    assert.equal(await loadService("src/lib/services/approvals.ts", db, { emails: withRealEmail(opts) }).notifyApprovalNeeded(G, null), false);
    assert.ok(db.tables.scheduled_posts.every((r) => r.approval_email_sent_at === null));
    assert.equal(await loadService("src/lib/services/approvals.ts", db, { emails: withRealEmail() }).notifyApprovalNeeded(G, null), true);
    assert.ok(db.tables.scheduled_posts.every((r) => r.approval_email_sent_at === iso(NOW)));
  }
});

test("the release touches only rows still carrying this call's stamp", async () => {
  const later = iso(NOW + 60_000);
  const db = makeDb({ scheduled_posts: [pending(1), pending(2)] });
  // While this call is sending, another run re-stamps row 1; the release must leave that stamp alone.
  const emails = { module: { sendApprovalNeededEmail: async () => { db.tables.scheduled_posts[0].approval_email_sent_at = later; return false; } }, sent: [] };
  assert.equal(await loadService("src/lib/services/approvals.ts", db, { emails }).notifyApprovalNeeded(G, null), false);
  assert.deepEqual(db.tables.scheduled_posts.map((r) => r.approval_email_sent_at), [later, null]);
});

test("a lookup failure releases the claim without spending the daily email budget", async () => {
  // The connecting user has no email address in the fake auth store.
  const db = makeDb({ scheduled_posts: [pending(1, { user_id: U.outsider })] }, { users: { [U.me]: { id: U.me } } });
  const emails = okEmails();
  assert.equal(await loadService("src/lib/services/approvals.ts", db, { emails }).notifyApprovalNeeded(G, null), false);
  assert.equal(emails.sent.length, 0);
  assert.equal(rateHits(db), 0);
  assert.equal(db.tables.scheduled_posts[0].approval_email_sent_at, null);
});

test("a refused daily limit also releases the claim", async () => {
  const db = makeDb({ scheduled_posts: [pending(1)] });
  await db.client.rpc("api_rate_hit", { p_actor: `user:${U.me}`, p_bucket: "approval_email", p_window_seconds: 86400, p_max: 20, p_cost: 20 });
  assert.equal(await approvals(db).notifyApprovalNeeded(G, null), false);
  assert.equal(db.tables.scheduled_posts[0].approval_email_sent_at, null);
});

test("a row on a teammate's account emails that teammate, named by their own account", async () => {
  const db = makeDb({ scheduled_posts: [pending(1, { provider: "bluesky", platform_account_id: A.mateBsky })] });
  const emails = okEmails();
  assert.equal(await loadService("src/lib/services/approvals.ts", db, { emails }).notifyApprovalNeeded(G, null), true);
  assert.equal(emails.sent[0].args[0], "mate@example.test");
  assert.equal(emails.sent[0].args[1].targets[0].account, `bluesky ${A.mateBsky.slice(-2)}`);
});

test("a member removed from the team is never emailed, even while their account row is still there", async () => {
  const db = makeDb({ scheduled_posts: [pending(1), pending(2, { provider: "bluesky", platform_account_id: A.mateBsky })] });
  db.tables.team_members = db.tables.team_members.filter((m) => !(m.team_id === T.team && m.user_id === U.mate));
  const emails = okEmails();
  assert.equal(await loadService("src/lib/services/approvals.ts", db, { emails }).notifyApprovalNeeded(G, null), true);
  assert.deepEqual(emails.sent.map((m) => m.args[0]), ["owner@example.test"]);
  assert.deepEqual(db.tables.scheduled_posts.map((r) => r.approval_email_sent_at), [iso(NOW), null]);
  // Only the removed member's row: nobody is emailed.
  const alone = makeDb({ scheduled_posts: [pending(2, { provider: "bluesky", platform_account_id: A.mateBsky })] });
  alone.tables.team_members = alone.tables.team_members.filter((m) => m.user_id !== U.mate);
  const none = okEmails();
  assert.equal(await loadService("src/lib/services/approvals.ts", alone, { emails: none }).notifyApprovalNeeded(G, null), false);
  assert.equal(none.sent.length, 0);
});
