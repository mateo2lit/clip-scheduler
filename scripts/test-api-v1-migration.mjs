// Run: node --test scripts/test-api-v1-migration.mjs
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { root } from "./harness.mjs";

const sql = () => fs.readFileSync(path.join(root, "supabase/migrations/20261209_api_v1.sql"), "utf8");
const NEW_TABLES = ["api_keys", "upload_tickets", "api_rate_counters", "api_idempotency", "api_audit_log"];

test("runs as one transaction", () => {
  assert.match(sql(), /^begin;$/m);
  assert.match(sql(), /^commit;$/m);
});

test("every new table exists with RLS on and no policies (service role only)", () => {
  for (const t of NEW_TABLES) {
    assert.match(sql(), new RegExp(`create table if not exists ${t} \\(`), t);
    assert.match(sql(), new RegExp(`alter table ${t} enable row level security;`), t);
  }
  assert.doesNotMatch(sql(), /create policy/i);
});

test("api_rate_hit, upload_ticket_claim and api_approve_rows are service-role only", () => {
  assert.match(sql(), /create or replace function api_rate_hit\(\s*p_actor text, p_bucket text, p_window_seconds int, p_max int, p_cost int default 1\s*\)/);
  assert.match(sql(), /returns table \(allowed boolean, remaining int, reset_at timestamptz\)/);
  assert.match(sql(), /create or replace function api_approve_rows\(p_team_id uuid, p_approved_by uuid, p_rows jsonb\)/);
  assert.match(sql(), /and sp\.pending_since = \(r->>'pending_since'\)::timestamptz;/);
  for (const fn of ["api_rate_hit\\(text, text, int, int, int\\)", "upload_ticket_claim\\(uuid\\)", "api_approve_rows\\(uuid, uuid, jsonb\\)"]) {
    assert.match(sql(), new RegExp(`revoke all on function ${fn} from public, anon, authenticated;`));
    assert.match(sql(), new RegExp(`grant execute on function ${fn} to service_role;`));
  }
});

test("scheduled_posts, uploads and notification_preferences get the spec's columns", () => {
  for (const col of ["pending_since", "source", "created_by_key_id", "created_by_client_id", "approved_at", "approved_by", "needs_choices", "approval_email_sent_at"]) {
    assert.match(sql(), new RegExp(`alter table scheduled_posts add column if not exists ${col}\\b`), col);
  }
  assert.match(sql(), /check \(source in \('web', 'api', 'mcp'\)\)/);
  for (const col of ["duration_seconds numeric", "width\\s+int", "height\\s+int"]) {
    assert.match(sql(), new RegExp(`alter table uploads add column if not exists ${col}`), col);
  }
  assert.match(sql(), /alter table uploads add column if not exists created_at timestamptz not null default now\(\);/, "listing and completion read uploads.created_at");
  assert.match(sql(), /notify_approval_needed boolean not null default true/);
  assert.match(sql(), /channel\s+text check \(channel in \('rest', 'mcp'\)\),/, "audit log records rest/mcp, null for website and worker");
});

test("refuses to run against a status check that would reject pending_approval", () => {
  assert.match(sql(), /raise exception 'scheduled_posts check constraint/);
});

test("the status guard looks only at check constraints on the status column, and refuses a non-text status column", () => {
  const guard = sql().slice(0, sql().indexOf("-- 1. API keys"));
  assert.match(guard, /= any \(c\.conkey\)/, "constraints are picked by conkey, not by their text");
  assert.doesNotMatch(guard, /ilike '%status%'/, "a constraint on privacy_status must not be checked");
  assert.match(guard, /a\.attname = 'status'/);
  assert.match(guard, /format_type\(a\.atttypid, a\.atttypmod\)/);
  assert.match(guard, /raise exception 'scheduled_posts\.status is of type %/);
});

test("api_approve_rows: empty input is false, a missing scheduled_for keeps the stored time, rows are locked in id order", () => {
  const fn = sql().slice(sql().indexOf("create or replace function api_approve_rows"), sql().indexOf("revoke all on function api_approve_rows"));
  // A CASE, not OR: Postgres does not promise to evaluate OR left to right, and jsonb_array_length
  // raises on a non-array, so a non-array p_rows must never reach it.
  assert.match(fn, /if \(case\s+when p_rows is null then true\s+when jsonb_typeof\(p_rows\) <> 'array' then true\s+else jsonb_array_length\(p_rows\) = 0\s+end\) then\s+return false;/);
  assert.doesNotMatch(fn, /jsonb_typeof\(p_rows\) <> 'array' or jsonb_array_length/);
  assert.match(fn, /scheduled_for\s+= coalesce\(\(r->>'scheduled_for'\)::timestamptz, sp\.scheduled_for\)/);
  assert.match(fn, /for r in select value from jsonb_array_elements\(p_rows\) order by value->>'id' loop/);
});

test("api_approve_rows pins each row to the account the approver read", () => {
  const fn = sql().slice(sql().indexOf("create or replace function api_approve_rows"), sql().indexOf("revoke all on function api_approve_rows"));
  assert.match(fn, /where sp\.id = \(r->>'id'\)::uuid\s+and sp\.team_id = p_team_id\s+and sp\.platform_account_id = \(r->>'platform_account_id'\)::uuid\s+and sp\.status = 'pending_approval'\s+and sp\.pending_since = \(r->>'pending_since'\)::timestamptz;/);
});

test("upload_tickets is indexed by user and by upload", () => {
  assert.match(sql(), /create index if not exists idx_upload_tickets_user on upload_tickets \(user_id\);/);
  assert.match(sql(), /create index if not exists idx_upload_tickets_upload on upload_tickets \(upload_id\);/);
});

test("anon and authenticated lose every table privilege on the new tables", () => {
  for (const t of NEW_TABLES) assert.match(sql(), new RegExp(`revoke all on table ${t} from anon, authenticated;`), t);
});

test("key modes default to prepare and keys are unique by hash", () => {
  assert.match(sql(), /mode\s+text not null default 'prepare' check \(mode in \('read', 'prepare', 'auto'\)\)/);
  assert.match(sql(), /key_hash\s+text not null unique/);
});

test("signed-in browsers cannot insert or update scheduled_posts (every write goes through server routes)", () => {
  const text = sql();
  assert.match(text, /^revoke insert, update on public\.scheduled_posts from anon, authenticated;$/m);
  const at = text.indexOf("revoke insert, update on public.scheduled_posts");
  assert.ok(at > text.indexOf("begin;") && at < text.indexOf("commit;"), "inside the single transaction");
  assert.match(text.slice(Math.max(0, at - 600), at), /--[^\n]*browser/i, "a comment explains why");
});
