// Run: node --test scripts/test-approval-email.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { loadTs, teamAuthAs } from "./harness.mjs";
import { makeDb, loadService, emailMock, plain, T, U, A, UP, NOW, HOUR, iso, id } from "./apiFixtures.mjs";

const G = id(1000);
const pending = (n, over = {}) => ({ id: id(1000 + n), group_id: G, team_id: T.team, user_id: U.me, platform_account_id: A.ig, provider: "instagram",
  upload_id: UP.ready, title: "My <b>clip</b>", description: "Hi", status: "pending_approval", pending_since: iso(NOW), approval_email_sent_at: null,
  scheduled_for: iso(NOW + HOUR), created_at: iso(NOW), ...over });

test("one email per group, to the connecting user, with the approval link and no caption text", async () => {
  const db = makeDb({ scheduled_posts: [pending(1), pending(2, { provider: "x", platform_account_id: A.x1, scheduled_for: null })] });
  const emails = emailMock();
  const s = loadService("src/lib/services/approvals.ts", db, { emails });
  assert.equal(await s.notifyApprovalNeeded(G, U.me, "My bot"), true);
  assert.equal(await s.notifyApprovalNeeded(G, U.me, "My bot"), false);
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
  assert.equal(await loadService("src/lib/services/approvals.ts", db).notifyApprovalNeeded(G, U.me, null), true);
  const recent = makeDb({ scheduled_posts: [pending(1, { approval_email_sent_at: iso(NOW - 29 * 60_000) })] });
  assert.equal(await loadService("src/lib/services/approvals.ts", recent).notifyApprovalNeeded(G, U.me, null), false);
  const off = makeDb({ scheduled_posts: [pending(1)], notification_preferences: [{ user_id: U.me, team_id: T.team, notify_approval_needed: false }] });
  assert.equal(await loadService("src/lib/services/approvals.ts", off).notifyApprovalNeeded(G, U.me, null), false);
  assert.equal(off.tables.scheduled_posts[0].approval_email_sent_at, null);
  const busy = makeDb({ scheduled_posts: [pending(1)] });
  await busy.client.rpc("api_rate_hit", { p_actor: `user:${U.me}`, p_bucket: "approval_email", p_window_seconds: 86400, p_max: 20, p_cost: 20 });
  assert.equal(await loadService("src/lib/services/approvals.ts", busy).notifyApprovalNeeded(G, U.me, null), false);
});

test("only the connecting user's pending rows are claimed, and a failure never throws", async () => {
  const db = makeDb({ scheduled_posts: [pending(1, { status: "scheduled" }), pending(2, { user_id: U.mate })] });
  const emails = emailMock();
  assert.equal(await loadService("src/lib/services/approvals.ts", db, { emails }).notifyApprovalNeeded(G, U.me, null), false);
  assert.equal(emails.sent.length, 0);
  assert.ok(db.tables.scheduled_posts.every((r) => r.approval_email_sent_at === null));

  const broken = makeDb({ scheduled_posts: [pending(1)] });
  const throwing = { module: { sendApprovalNeededEmail: async () => { throw new Error("smtp down"); } }, sent: [] };
  assert.equal(await loadService("src/lib/services/approvals.ts", broken, { emails: throwing }).notifyApprovalNeeded(G, U.me, null), false);
});

function loadEmail() {
  const sent = [];
  const email = loadTs("src/lib/email.ts", { env: { RESEND_API_KEY: "re_test", NEXT_PUBLIC_APP_URL: "https://clipdash.test" },
    mocks: { resend: { Resend: class { constructor() { this.emails = { send: async (m) => { sent.push(m); } }; } } } } });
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

test("preferences: the new switch defaults on and can be turned off", async () => {
  const db = makeDb();
  const route = loadService("src/app/api/notifications/preferences/route.ts", db, { mocks: { "@/lib/teamAuth": teamAuthAs({ userId: U.me, teamId: T.team, role: "owner" }) } });
  const got = await (await route.GET(new Request("https://clipdash.test/api/notifications/preferences"))).json();
  assert.equal(got.preferences.notify_approval_needed, true);
  await route.PUT(new Request("https://clipdash.test/api/notifications/preferences", { method: "PUT", body: JSON.stringify({ notify_approval_needed: false }) }));
  assert.equal(db.tables.notification_preferences[0].notify_approval_needed, false);
  // A first save that is not this switch still creates the row with it on.
  const fresh = makeDb();
  const route2 = loadService("src/app/api/notifications/preferences/route.ts", fresh, { mocks: { "@/lib/teamAuth": teamAuthAs({ userId: U.me, teamId: T.team, role: "owner" }) } });
  await route2.PUT(new Request("https://clipdash.test/api/notifications/preferences", { method: "PUT", body: JSON.stringify({ notify_reconnect: false }) }));
  assert.equal(fresh.tables.notification_preferences[0].notify_approval_needed, true);
});
