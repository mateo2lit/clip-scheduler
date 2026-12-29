// Run: node --test scripts/test-support-tickets.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { loadModule, fakeDb, nextServer, teamAuthAs } from "./harness.mjs";

const TICKET = { id: "tk", email: "a&b@example.invalid", subject: "<b>Help</b>", type: "bug", status: "open" };
/** An email sender that takes a moment, so an answer that didn't wait for it is noticed. */
function mailer(fail = false) {
  const sent = [];
  const send = (kind) => async (...args) => {
    await new Promise((r) => setTimeout(r, 20));
    if (fail) throw new Error("mail down");
    sent.push([kind, ...args]);
    return true;
  };
  return { sent, mocks: { sendSupportTicketUserEmail: send("user"), sendSupportTicketAdminEmail: send("admin"), sendSupportTicketResolvedEmail: send("resolved") } };
}

async function submit({ recent = 0, fail = false } = {}) {
  const db = fakeDb({ support_tickets: (q) => (q.ops.includes("insert") ? { data: TICKET, error: null } : { data: Array(recent).fill({ id: "x" }), error: null }) });
  const mail = mailer(fail);
  const route = loadModule("src/app/api/support/tickets/route.ts", {
    "next/server": nextServer, "@/lib/supabaseAdmin": { supabaseAdmin: db },
    "@/lib/teamAuth": teamAuthAs({ teamId: "t", userId: "u", role: "member" }), "@/lib/email": mail.mocks,
  });
  const res = await route.exports.POST(new Request("https://x", { method: "POST",
    body: JSON.stringify({ subject: "Help", description: "It broke", type: "bug" }) }));
  return { status: res.status, body: await res.json(), db, sent: mail.sent.map(([k]) => k) };
}

test("both emails are out before the answer is", async () => {
  const out = await submit();
  assert.equal(out.status, 200);
  assert.deepEqual(out.sent.sort(), ["admin", "user"]);
});

test("a ticket is saved even when email is down", async () => {
  assert.equal((await submit({ fail: true })).status, 200);
});

test("ten tickets a day per person", async () => {
  assert.equal((await submit({ recent: 9 })).status, 200);
  const out = await submit({ recent: 10 });
  assert.equal(out.status, 429);
  assert.match(out.body.error, /10 tickets a day/);
  assert.deepEqual(out.sent, []);
  assert.equal(out.db.queries.some((q) => q.ops.includes("insert")), false);
});

async function openLink(method, { secret = "s3cret", status = "open" } = {}) {
  const db = fakeDb({ support_tickets: (q) => (q.ops.includes("update") ? { data: null, error: null } : { data: { ...TICKET, status }, error: null }) });
  const mail = mailer();
  const route = loadModule("src/app/api/support/tickets/[id]/resolve/route.ts", {
    "@/lib/supabaseAdmin": { supabaseAdmin: db }, "@/lib/email": mail.mocks,
  }, { env: { SUPPORT_ADMIN_SECRET: "s3cret" } });
  const res = await route.exports[method](new Request(`https://x/api/support/tickets/tk/resolve?secret=${secret}`, { method }), { params: Promise.resolve({ id: "tk" }) });
  return { status: res.status, headers: res.headers, html: await res.text(), changed: db.queries.some((q) => q.ops.includes("update")), sent: mail.sent };
}

test("opening a resolve link changes nothing and emails nobody; it shows a button", async () => {
  const out = await openLink("GET");
  assert.equal(out.status, 200);
  assert.equal(out.changed, false);
  assert.deepEqual(out.sent, []);
  assert.match(out.html, /<form method="post"/);
  assert.match(out.html, /&lt;b&gt;Help&lt;\/b&gt;/);
  assert.doesNotMatch(out.html, /<b>Help|s3cret/);
  assert.equal(out.headers.get("cache-control"), "no-store");
  assert.equal(out.headers.get("referrer-policy"), "no-referrer");
});

test("pressing the button resolves the ticket and tells the customer once", async () => {
  const out = await openLink("POST");
  assert.equal(out.changed, true);
  assert.equal(out.sent.length, 1);
  const again = await openLink("POST", { status: "resolved" });
  assert.equal(again.changed, false);
  assert.deepEqual(again.sent, []);
});

test("a wrong secret is refused either way", async () => {
  for (const method of ["GET", "POST"]) {
    const out = await openLink(method, { secret: "nope" });
    assert.equal(out.status, 403);
    assert.equal(out.changed, false);
  }
});
