-- supabase/migrations/20261209_api_v1.sql
-- Phase 1a: API keys, upload tickets, rate limits, idempotency, audit log, approval columns.
-- Run by hand in the Supabase SQL Editor (supabase.skipDbPush=true) BEFORE deploying code that uses it.
-- Every new table has RLS on and no policies: only the service role can touch them.

begin;

-- 0. Refuse to run if scheduled_posts.status could not hold 'pending_approval': the column must be
--    text/varchar (an enum or domain would pass the check below and fail at runtime), and every
--    check constraint that covers the status column (by conkey, not by its text) must allow it.
do $$
declare
  r      record;
  v_type text;
begin
  select format_type(a.atttypid, a.atttypmod) into v_type
    from pg_attribute a
   where a.attrelid = 'public.scheduled_posts'::regclass
     and a.attname = 'status'
     and not a.attisdropped;
  if v_type is null then
    raise exception 'scheduled_posts.status column not found';
  end if;
  if v_type <> 'text' and v_type not like 'character varying%' then
    raise exception 'scheduled_posts.status is of type %, not text or varchar; it cannot hold pending_approval as written. Convert it to text first', v_type;
  end if;

  for r in
    select c.conname, pg_get_constraintdef(c.oid) as def
      from pg_constraint c
      join pg_attribute a
        on a.attrelid = c.conrelid
       and a.attname = 'status'
       and not a.attisdropped
     where c.conrelid = 'public.scheduled_posts'::regclass
       and c.contype = 'c'
       and a.attnum = any (c.conkey)
  loop
    if r.def not ilike '%pending_approval%' then
      raise exception 'scheduled_posts check constraint % (%) does not allow pending_approval; extend it first', r.conname, r.def;
    end if;
  end loop;
end $$;

-- 1. API keys
create table if not exists api_keys (
  id                  uuid primary key default gen_random_uuid(),
  team_id             uuid not null references teams(id) on delete cascade,
  user_id             uuid not null references auth.users(id) on delete cascade,
  name                text not null check (char_length(name) between 1 and 60),
  key_prefix          text not null,
  key_hash            text not null unique,
  mode                text not null default 'prepare' check (mode in ('read', 'prepare', 'auto')),
  allowed_account_ids uuid[],
  expires_at          timestamptz,
  last_used_at        timestamptz,
  revoked_at          timestamptz,
  created_at          timestamptz not null default now()
);
create index if not exists idx_api_keys_team on api_keys (team_id);
create index if not exists idx_api_keys_user on api_keys (user_id);
alter table api_keys enable row level security;
revoke all on table api_keys from anon, authenticated;

-- 2. Upload tickets (ticket id = the uploads.id the completed upload gets)
create table if not exists upload_tickets (
  id               uuid primary key default gen_random_uuid(),
  team_id          uuid not null references teams(id) on delete cascade,
  user_id          uuid not null references auth.users(id) on delete cascade,
  actor            text not null,
  object_path      text not null unique,
  filename         text not null,
  declared_size    bigint not null check (declared_size > 0),
  content_type     text not null,
  status           text not null default 'pending'
                     check (status in ('pending', 'uploaded', 'completed', 'failed', 'expired')),
  failure_reason   text,
  upload_id        uuid references uploads(id) on delete set null,
  human_token_hash text not null unique,
  expires_at       timestamptz not null,
  claimed_at       timestamptz,
  completed_at     timestamptz,  -- completed: when it finished; expired/failed: when the nightly cleanup swept its file (null = not yet)
  created_at       timestamptz not null default now()
);
create index if not exists idx_upload_tickets_team_created on upload_tickets (team_id, created_at desc);
create index if not exists idx_upload_tickets_status_created on upload_tickets (status, created_at);
create index if not exists idx_upload_tickets_user on upload_tickets (user_id);
create index if not exists idx_upload_tickets_upload on upload_tickets (upload_id);
alter table upload_tickets enable row level security;
revoke all on table upload_tickets from anon, authenticated;

-- Atomic claim so two concurrent "complete" calls can't both insert an uploads row.
-- A claim older than 5 minutes (a killed run) can be taken over.
create or replace function upload_ticket_claim(p_ticket_id uuid)
returns setof upload_tickets
language sql
security definer
set search_path = public
as $$
  update upload_tickets
     set status = 'uploaded', claimed_at = now()
   where id = p_ticket_id
     and (status = 'pending'
          or (status = 'uploaded' and claimed_at < now() - interval '5 minutes'))
  returning *;
$$;
revoke all on function upload_ticket_claim(uuid) from public, anon, authenticated;
grant execute on function upload_ticket_claim(uuid) to service_role;

-- 3. Rate limits (fixed windows, no Redis). A refused hit does not consume quota.
create table if not exists api_rate_counters (
  actor        text not null,
  bucket       text not null,
  window_start timestamptz not null,
  count        int not null default 0,
  primary key (actor, bucket, window_start)
);
create index if not exists idx_api_rate_counters_window on api_rate_counters (window_start);
alter table api_rate_counters enable row level security;
revoke all on table api_rate_counters from anon, authenticated;

create or replace function api_rate_hit(
  p_actor text, p_bucket text, p_window_seconds int, p_max int, p_cost int default 1
)
returns table (allowed boolean, remaining int, reset_at timestamptz)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_window timestamptz := to_timestamp(floor(extract(epoch from clock_timestamp()) / p_window_seconds) * p_window_seconds);
  v_count  int;
begin
  insert into api_rate_counters (actor, bucket, window_start, count)
  values (p_actor, p_bucket, v_window, 0)
  on conflict (actor, bucket, window_start) do nothing;

  update api_rate_counters c
     set count = c.count + p_cost
   where c.actor = p_actor and c.bucket = p_bucket and c.window_start = v_window
     and c.count + p_cost <= p_max
  returning c.count into v_count;

  if found then
    return query select true, p_max - v_count, v_window + make_interval(secs => p_window_seconds);
  else
    select c.count into v_count
      from api_rate_counters c
     where c.actor = p_actor and c.bucket = p_bucket and c.window_start = v_window;
    return query select false, greatest(p_max - coalesce(v_count, 0), 0), v_window + make_interval(secs => p_window_seconds);
  end if;
end;
$$;
revoke all on function api_rate_hit(text, text, int, int, int) from public, anon, authenticated;
grant execute on function api_rate_hit(text, text, int, int, int) to service_role;

-- 4. Idempotency (24 h)
create table if not exists api_idempotency (
  id           uuid primary key default gen_random_uuid(),
  team_id      uuid not null references teams(id) on delete cascade,
  actor_id     text not null,
  key          text not null check (char_length(key) between 1 and 255),
  request_hash text not null,
  status_code  int,
  response     jsonb,
  created_at   timestamptz not null default now(),
  unique (team_id, actor_id, key)
);
create index if not exists idx_api_idempotency_created on api_idempotency (created_at);
alter table api_idempotency enable row level security;
revoke all on table api_idempotency from anon, authenticated;

-- 5. Audit log (90 days)
create table if not exists api_audit_log (
  id          uuid primary key default gen_random_uuid(),
  team_id     uuid not null references teams(id) on delete cascade,
  user_id     uuid,
  actor_kind  text not null check (actor_kind in ('api_key', 'oauth', 'web', 'system')),
  key_id      uuid,
  client_id   text,
  action      text not null,
  target_type text,
  target_id   text,
  outcome     text not null check (outcome in ('ok', 'denied', 'error')),
  detail      text,
  channel     text check (channel in ('rest', 'mcp')),  -- null = website or nightly worker
  ip          text,
  user_agent  text,
  created_at  timestamptz not null default now()
);
create index if not exists idx_api_audit_team_created on api_audit_log (team_id, created_at desc);
create index if not exists idx_api_audit_created on api_audit_log (created_at);
alter table api_audit_log enable row level security;
revoke all on table api_audit_log from anon, authenticated;

-- 6. scheduled_posts: approval and provenance
alter table scheduled_posts add column if not exists pending_since          timestamptz;
alter table scheduled_posts add column if not exists source                 text not null default 'web'
  check (source in ('web', 'api', 'mcp'));
alter table scheduled_posts add column if not exists created_by_key_id      uuid;
alter table scheduled_posts add column if not exists created_by_client_id   text;
alter table scheduled_posts add column if not exists approved_at            timestamptz;
alter table scheduled_posts add column if not exists approved_by            uuid;
alter table scheduled_posts add column if not exists needs_choices          text[] not null default '{}';
alter table scheduled_posts add column if not exists approval_email_sent_at timestamptz;
create index if not exists idx_scheduled_posts_pending_since on scheduled_posts (pending_since)
  where status = 'pending_approval';
create index if not exists idx_scheduled_posts_account_time on scheduled_posts (platform_account_id, scheduled_for);
create index if not exists idx_scheduled_posts_upload_id_api on scheduled_posts (upload_id);
create index if not exists idx_scheduled_posts_source_created on scheduled_posts (source, created_at)
  where source <> 'web';

-- 6a. The browser only reads and deletes posts; every insert and update goes through server
-- routes with the service role. A signed-in browser must not be able to move a post to
-- 'scheduled' or change content that was already approved, so it loses those two privileges.
-- (Select and delete are left as they are; the row-level policies still apply to them.)
revoke insert, update on public.scheduled_posts from anon, authenticated;

-- 6b. Approve a group atomically. Each row is approved only if it is still pending AND its
-- pending_since equals the value the approver's request read (an API edit in between moves
-- pending_since) AND it is still on the platform account the approver read (the person who
-- connected that account is the approver). If any row fails, everything rolls back and the
-- function returns false.
-- An empty or non-array p_rows approves nothing and returns false. A row without scheduled_for
-- keeps its stored time. Rows are updated in id order, so two concurrent approvals of one group
-- take their row locks in the same order and cannot deadlock.
-- p_rows: [{ id, platform_account_id, pending_since, scheduled_for?, privacy_status?, youtube_settings?, tiktok_settings?, pinterest_settings? }]
create or replace function api_approve_rows(p_team_id uuid, p_approved_by uuid, p_rows jsonb)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  r jsonb;
  n int;
begin
  -- CASE, not OR: Postgres does not promise to evaluate OR left to right, and
  -- jsonb_array_length raises on a non-array. The parentheses are needed: without them PL/pgSQL
  -- takes the CASE's first THEN as the IF's own, and the function cannot be created.
  if (case
       when p_rows is null then true
       when jsonb_typeof(p_rows) <> 'array' then true
       else jsonb_array_length(p_rows) = 0
     end) then
    return false;
  end if;
  for r in select value from jsonb_array_elements(p_rows) order by value->>'id' loop
    update scheduled_posts sp
       set status             = 'scheduled',
           approved_at        = now(),
           approved_by        = p_approved_by,
           needs_choices      = '{}',
           scheduled_for      = coalesce((r->>'scheduled_for')::timestamptz, sp.scheduled_for),
           privacy_status     = coalesce(r->>'privacy_status', sp.privacy_status),
           youtube_settings   = case when r ? 'youtube_settings'   then r->'youtube_settings'   else sp.youtube_settings end,
           tiktok_settings    = case when r ? 'tiktok_settings'    then r->'tiktok_settings'    else sp.tiktok_settings end,
           pinterest_settings = case when r ? 'pinterest_settings' then r->'pinterest_settings' else sp.pinterest_settings end
     where sp.id = (r->>'id')::uuid
       and sp.team_id = p_team_id
       and sp.platform_account_id = (r->>'platform_account_id')::uuid
       and sp.status = 'pending_approval'
       and sp.pending_since = (r->>'pending_since')::timestamptz;
    get diagnostics n = row_count;
    if n <> 1 then
      raise exception 'api_approve_rows: row % changed', r->>'id';
    end if;
  end loop;
  return true;
exception
  when raise_exception then
    return false; -- the block's updates are rolled back
end;
$$;
revoke all on function api_approve_rows(uuid, uuid, jsonb) from public, anon, authenticated;
grant execute on function api_approve_rows(uuid, uuid, jsonb) to service_role;

-- 7. uploads: probe results
alter table uploads add column if not exists duration_seconds numeric;
alter table uploads add column if not exists width            int;
alter table uploads add column if not exists height           int;
-- The API lists uploads by created_at and completion reads it; make sure the column exists.
alter table uploads add column if not exists created_at timestamptz not null default now();

-- 8. Approval email preference
alter table notification_preferences add column if not exists notify_approval_needed boolean not null default true;

commit;
