-- supabase/migrations/20261228000001_ai_app_sign_in.sql
-- "Sign in with Clip Dash" for AI apps, and one-use tickets for approving a post inside the chat.
-- Run by hand in the Supabase SQL Editor, AFTER 20261209_api_v1.sql and BEFORE turning the feature on
-- (OAUTH_SIGN_IN=on). Safe to run twice, and over an earlier copy of this file: it brings that up to
-- date. Nothing older changes: two columns are added to existing tables, both empty.
-- Every table: RLS on, no policies, no rights for the browser's roles, so only the server can use it.
-- Codes, tokens and tickets are stored only as SHA-256.

begin;

-- 1. AI apps we have seen: one whose metadata document we fetched (cimd), or one that registered
--    itself (dcr). Its name is the one in our own list, never the one it claims.
create table if not exists public.oauth_clients (
  client_id     text primary key check (char_length(client_id) between 1 and 500),
  kind          text not null check (kind in ('cimd', 'dcr')),
  name          text not null check (char_length(name) between 1 and 80),
  redirect_uris text[] not null check (cardinality(redirect_uris) between 1 and 20),
  fetched_at    timestamptz,
  cache_until   timestamptz,
  blocked_at    timestamptz,             -- set by hand to shut one app out at once
  created_at    timestamptz not null default now(),
  last_used_at  timestamptz
);

-- 2. One row per opened permission page. request_hash is the id in the page's address; browser_hash
--    is a cookie, so a request started in one browser cannot be answered in another.
create table if not exists public.oauth_requests (
  request_hash   text primary key,
  browser_hash   text not null,
  client_id      text not null references public.oauth_clients(client_id) on delete cascade,
  redirect_uri   text not null,
  state          text check (char_length(state) <= 4000),
  code_challenge text not null check (code_challenge ~ '^[A-Za-z0-9_-]{43}$'),
  scope          text not null,
  resource       text not null,
  expires_at     timestamptz not null,
  decided_at     timestamptz,
  created_at     timestamptz not null default now()
);
create index if not exists idx_oauth_requests_expires on public.oauth_requests (expires_at);
create index if not exists idx_oauth_requests_client on public.oauth_requests (client_id);

-- 3. A connected app: who, which workspace, what it may do. Read on every call, so a change in
--    Settings works at once. One row per sign-in.
create table if not exists public.oauth_connections (
  id                  uuid primary key default gen_random_uuid(),
  team_id             uuid not null references public.teams(id) on delete cascade,
  user_id             uuid not null references auth.users(id) on delete cascade,
  client_id           text not null,
  client_name         text not null,
  redirect_host       text not null,
  mode                text not null default 'prepare' check (mode in ('read', 'prepare', 'auto')),
  allowed_account_ids uuid[] not null    -- always an explicit list; accounts added later are not included
                        check (cardinality(allowed_account_ids) between 1 and 200),
  allow_chat_approval boolean not null default false,  -- the person may approve posts inside the chat
  consent_version     text not null,     -- the version of the text the person ticked
  consented_at        timestamptz not null default now(),
  scope               text not null,
  resource            text not null,
  activated_at        timestamptz,       -- null until the app exchanged its code
  last_used_at        timestamptz,
  expires_at          timestamptz not null,
  revoked_at          timestamptz,
  revoked_reason      text check (revoked_reason in
                        ('user', 'admin', 'app', 'replaced', 'token_reuse', 'code_reuse', 'password_reset', 'left_team')),
  created_at          timestamptz not null default now()
);
create index if not exists idx_oauth_connections_user on public.oauth_connections (user_id, team_id);
create index if not exists idx_oauth_connections_team on public.oauth_connections (team_id);
create index if not exists idx_oauth_connections_client on public.oauth_connections (client_id);

-- 4. Authorization codes: one use, 60 seconds.
create table if not exists public.oauth_codes (
  code_hash      text primary key,
  connection_id  uuid not null references public.oauth_connections(id) on delete cascade,
  client_id      text not null,
  redirect_uri   text not null,
  code_challenge text not null,
  resource       text not null,
  expires_at     timestamptz not null,
  used_at        timestamptz,
  created_at     timestamptz not null default now()
);
create index if not exists idx_oauth_codes_connection on public.oauth_codes (connection_id);
create index if not exists idx_oauth_codes_expires on public.oauth_codes (expires_at);

-- 5. Access and refresh tokens. A used refresh token stays until it expires, so its reuse is noticed.
create table if not exists public.oauth_tokens (
  token_hash    text primary key,
  kind          text not null check (kind in ('access', 'refresh')),
  connection_id uuid not null references public.oauth_connections(id) on delete cascade,
  parent_hash   text,                    -- the refresh token this one was issued from
  expires_at    timestamptz not null,
  used_at       timestamptz,             -- access: first use
  rotated_at    timestamptz,             -- refresh: when it was exchanged
  repeated_at   timestamptz,             -- refresh: the first late repeat (see oauth_refresh); its short window counts from here
  next_hash     text,                    -- refresh: the token it was exchanged for
  next_salt     text,                    -- refresh: with the OLD token, re-creates that same next token
  created_at    timestamptz not null default now()
);
-- An earlier copy of this file made the table without this column.
alter table public.oauth_tokens add column if not exists repeated_at timestamptz;
create index if not exists idx_oauth_tokens_connection on public.oauth_tokens (connection_id);
create index if not exists idx_oauth_tokens_parent on public.oauth_tokens (parent_hash);
create index if not exists idx_oauth_tokens_expires on public.oauth_tokens (expires_at);

-- 6. One-use tickets for approving inside the chat. Each is bound to one person, workspace and
--    connection, to a video, a post group, or both, and to the exact content the person was shown.
create table if not exists public.oauth_chat_tickets (
  ticket_hash   text primary key,
  user_id       uuid not null references auth.users(id) on delete cascade,
  team_id       uuid not null references public.teams(id) on delete cascade,
  connection_id uuid not null references public.oauth_connections(id) on delete cascade,
  upload_id     uuid references public.uploads(id) on delete cascade,
  group_id      uuid,                    -- scheduled_posts.group_id (a group has no table of its own)
  content_version text not null check (content_version ~ '^[0-9a-f]{32}$'),  -- a hash of all the box showed (services/chatApprovals.ts)
  expires_at    timestamptz not null default now() + interval '15 minutes',
  used_at       timestamptz,
  created_at    timestamptz not null default now(),
  check (upload_id is not null or group_id is not null),
  check (expires_at <= created_at + interval '1 hour')
);
-- An earlier copy of this file made the table without content_version. A ticket from then does not say
-- what was shown, so it is marked as used (they lived 15 minutes, and nothing gave any out yet).
alter table public.oauth_chat_tickets add column if not exists content_version text check (content_version ~ '^[0-9a-f]{32}$');
update public.oauth_chat_tickets set content_version = repeat('0', 32), used_at = coalesce(used_at, now()) where content_version is null;
alter table public.oauth_chat_tickets alter column content_version set not null;
create index if not exists idx_oauth_chat_tickets_expires on public.oauth_chat_tickets (expires_at);
create index if not exists idx_oauth_chat_tickets_connection on public.oauth_chat_tickets (connection_id);
create index if not exists idx_oauth_chat_tickets_upload on public.oauth_chat_tickets (upload_id);
create index if not exists idx_oauth_chat_tickets_user on public.oauth_chat_tickets (user_id);
create index if not exists idx_oauth_chat_tickets_team on public.oauth_chat_tickets (team_id);

do $$
declare t text;
begin
  foreach t in array array['oauth_clients', 'oauth_requests', 'oauth_connections', 'oauth_codes', 'oauth_tokens', 'oauth_chat_tickets'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on table public.%I from public, anon, authenticated', t);
    execute format('grant select, insert, update, delete on table public.%I to service_role', t);
  end loop;
end $$;

-- 7. Which connection made a post or did something. Written only for connected apps.
alter table public.scheduled_posts add column if not exists created_by_connection_id uuid;
alter table public.api_audit_log   add column if not exists connection_id uuid;

-- 8. Allow: answers the request once, and creates the connection and its code together.
--    result: ok | gone (unknown, answered, expired or another browser) | limit
create or replace function public.oauth_approve(
  p_request_hash text, p_browser_hash text, p_user_id uuid, p_team_id uuid, p_client_name text,
  p_redirect_host text, p_mode text, p_account_ids uuid[], p_consent_version text, p_code_hash text,
  p_code_seconds int, p_connection_days int, p_max_connections int
)
returns table (result text, connection_id uuid)
language plpgsql security definer set search_path = ''
as $$
declare
  q    public.oauth_requests%rowtype;
  v_id uuid;
  n    int;
begin
  -- One person's approvals run one after another, so the limit below cannot be passed by two at once.
  perform pg_advisory_xact_lock(hashtextextended('oauth:' || p_user_id::text, 0));

  select count(*) into n from public.oauth_connections c
   where c.user_id = p_user_id and c.team_id = p_team_id
     and c.activated_at is not null and c.revoked_at is null and c.expires_at > now();
  if n >= p_max_connections then
    return query select 'limit'::text, null::uuid;
    return;
  end if;

  update public.oauth_requests r
     set decided_at = now()
   where r.request_hash = p_request_hash
     and r.browser_hash = p_browser_hash
     and r.decided_at is null
     and r.expires_at > now()
  returning r.* into q;
  if not found then
    return query select 'gone'::text, null::uuid;
    return;
  end if;

  insert into public.oauth_connections
    (team_id, user_id, client_id, client_name, redirect_host, mode, allowed_account_ids, consent_version, scope, resource, expires_at)
  values
    (p_team_id, p_user_id, q.client_id, p_client_name, p_redirect_host, p_mode, p_account_ids, p_consent_version, q.scope, q.resource,
     now() + make_interval(days => p_connection_days))
  returning id into v_id;

  insert into public.oauth_codes (code_hash, connection_id, client_id, redirect_uri, code_challenge, resource, expires_at)
  values (p_code_hash, v_id, q.client_id, q.redirect_uri, q.code_challenge, q.resource,
          now() + make_interval(secs => p_code_seconds));

  return query select 'ok'::text, v_id;
end;
$$;

-- 9. Code to tokens. p_challenge is S256 of the verifier the app sent. p_redirect_uri may be null
--    (OAuth 2.1 apps leave it out).
--    result: ok | invalid | replayed (used a second time: this call ended the connection)
create or replace function public.oauth_redeem_code(
  p_code_hash text, p_client_id text, p_redirect_uri text, p_challenge text, p_resource text,
  p_access_hash text, p_refresh_hash text, p_access_seconds int, p_refresh_days int, p_max_per_client int
)
returns table (result text, connection_id uuid, scope text)
language plpgsql security definer set search_path = ''
as $$
declare
  k public.oauth_codes%rowtype;
  c public.oauth_connections%rowtype;
begin
  select * into k from public.oauth_codes x where x.code_hash = p_code_hash for update;
  -- A wrong app, address, verifier or resource changes nothing: otherwise anyone who saw a code could
  -- break the real sign-in. (IS DISTINCT FROM, so a null argument counts as wrong, never as unknown.)
  if not found
     or k.client_id is distinct from p_client_id
     or k.code_challenge is distinct from p_challenge
     or k.resource is distinct from p_resource
     or (p_redirect_uri is not null and k.redirect_uri <> p_redirect_uri) then
    return query select 'invalid'::text, null::uuid, null::text;
    return;
  end if;

  if k.used_at is not null then
    update public.oauth_connections x set revoked_at = now(), revoked_reason = 'code_reuse'
     where x.id = k.connection_id and x.revoked_at is null;
    -- Told apart only once, so it is written down and emailed once.
    return query select case when found then 'replayed' else 'invalid' end, k.connection_id, null::text;
    return;
  end if;

  select * into c from public.oauth_connections x where x.id = k.connection_id for update;
  if k.expires_at <= now() or c.revoked_at is not null then
    return query select 'invalid'::text, null::uuid, null::text;
    return;
  end if;

  update public.oauth_codes x set used_at = now() where x.code_hash = p_code_hash;
  update public.oauth_connections x set activated_at = now() where x.id = c.id;
  insert into public.oauth_tokens (token_hash, kind, connection_id, expires_at) values
    (p_access_hash,  'access',  c.id, least(now() + make_interval(secs => p_access_seconds), c.expires_at)),
    (p_refresh_hash, 'refresh', c.id, least(now() + make_interval(days => p_refresh_days), c.expires_at));

  -- The same app signed in again many times: the ones unused longest go. One person at a time, so two
  -- sign-ins finishing together cannot wait for each other's rows.
  perform pg_advisory_xact_lock(hashtextextended('oauth:' || c.user_id::text, 0));
  update public.oauth_connections x set revoked_at = now(), revoked_reason = 'replaced'
   where x.id in (
     select o.id from public.oauth_connections o
      where o.user_id = c.user_id and o.team_id = c.team_id and o.client_id = c.client_id and o.id <> c.id
        and o.activated_at is not null and o.revoked_at is null
      order by coalesce(o.last_used_at, o.created_at) desc, o.id
      offset greatest(p_max_per_client - 1, 0));

  return query select 'ok'::text, c.id, c.scope;
end;
$$;

-- 10. Refresh. The app sends its old token; we store only hashes. The new token is
--     HMAC-SHA256(key = old token, message = salt), so a repeat of the same request can be given the
--     same new token without us ever storing it.
--     A repeat counts as honest when it comes within p_grace_seconds, or within p_lost_hours while
--     nothing issued by that exchange has been used (the answer never arrived). Any other repeat is
--     theft: the connection is revoked.
--     A late repeat also takes back the access tokens given out before it: if the first request was a
--     thief's, waiting quietly with an unused token, that token stops here. The app may send its late
--     repeat twice at almost the same moment, so the short window counts once more from the first late
--     repeat; once only, or a thief who keeps asking could hold it open.
--     result: ok | repeat (use the returned salt) | invalid | reused
create or replace function public.oauth_refresh(
  p_old_hash text, p_client_id text, p_new_hash text, p_salt text, p_access_hash text,
  p_access_seconds int, p_refresh_days int, p_grace_seconds int, p_lost_hours int
)
returns table (result text, connection_id uuid, scope text, salt text)
language plpgsql security definer set search_path = ''
as $$
declare
  t public.oauth_tokens%rowtype;
  c public.oauth_connections%rowtype;
  honest boolean;
  recent boolean;
begin
  select * into t from public.oauth_tokens x where x.token_hash = p_old_hash and x.kind = 'refresh' for update;
  if not found then
    return query select 'invalid'::text, null::uuid, null::text, null::text;
    return;
  end if;
  select * into c from public.oauth_connections x where x.id = t.connection_id for update;
  if c.client_id is distinct from p_client_id or c.revoked_at is not null or c.expires_at <= now() or t.expires_at <= now() then
    return query select 'invalid'::text, null::uuid, null::text, null::text;
    return;
  end if;

  if t.rotated_at is null then
    update public.oauth_tokens x set rotated_at = now(), next_hash = p_new_hash, next_salt = p_salt
     where x.token_hash = p_old_hash;
    insert into public.oauth_tokens (token_hash, kind, connection_id, parent_hash, expires_at) values
      (p_new_hash,    'refresh', c.id, p_old_hash, least(now() + make_interval(days => p_refresh_days), c.expires_at)),
      (p_access_hash, 'access',  c.id, p_old_hash, least(now() + make_interval(secs => p_access_seconds), c.expires_at));
    return query select 'ok'::text, c.id, c.scope, p_salt;
    return;
  end if;

  recent := coalesce(t.repeated_at, t.rotated_at) > now() - make_interval(secs => p_grace_seconds);
  honest := recent
            or (t.rotated_at > now() - make_interval(hours => p_lost_hours)
                and not exists (
                  select 1 from public.oauth_tokens x
                   where x.parent_hash = p_old_hash
                     and (x.used_at is not null or x.rotated_at is not null)));
  if honest then
    if not recent then
      delete from public.oauth_tokens x where x.parent_hash = p_old_hash and x.kind = 'access';
      update public.oauth_tokens x set repeated_at = coalesce(x.repeated_at, now()) where x.token_hash = p_old_hash;
    end if;
    insert into public.oauth_tokens (token_hash, kind, connection_id, parent_hash, expires_at) values
      (p_access_hash, 'access', c.id, p_old_hash, least(now() + make_interval(secs => p_access_seconds), c.expires_at));
    return query select 'repeat'::text, c.id, c.scope, t.next_salt;
    return;
  end if;

  update public.oauth_connections x set revoked_at = now(), revoked_reason = 'token_reuse' where x.id = c.id;
  return query select 'reused'::text, c.id, null::text, null::text;
end;
$$;

-- 11. One access token's connection (no row = unknown token). Notes the first use of the token and,
--     at most once a minute, of the connection. The caller decides: expiry, revocation, blocked app,
--     resource, team membership, plan.
create or replace function public.oauth_access(p_access_hash text)
returns table (connection_id uuid, team_id uuid, user_id uuid, client_id text, client_name text, mode text,
               allowed_account_ids uuid[], resource text, token_expires_at timestamptz,
               connection_expires_at timestamptz, revoked_at timestamptz, client_blocked boolean)
language plpgsql security definer set search_path = ''
as $$
begin
  update public.oauth_tokens x set used_at = now()
   where x.token_hash = p_access_hash and x.kind = 'access' and x.used_at is null;
  update public.oauth_connections c set last_used_at = now()
    from public.oauth_tokens x
   where x.token_hash = p_access_hash and x.kind = 'access' and c.id = x.connection_id
     and x.expires_at > now() and c.revoked_at is null
     and (c.last_used_at is null or c.last_used_at < now() - interval '1 minute');
  return query
    select c.id, c.team_id, c.user_id, c.client_id, c.client_name, c.mode, c.allowed_account_ids, c.resource,
           x.expires_at, c.expires_at, c.revoked_at,
           exists (select 1 from public.oauth_clients k where k.client_id = c.client_id and k.blocked_at is not null)
      from public.oauth_tokens x join public.oauth_connections c on c.id = x.connection_id
     where x.token_hash = p_access_hash and x.kind = 'access';
end;
$$;

-- 12. Uses a chat ticket: true once, and only for the exact person, workspace, connection, video,
--     group and content it was made for, while the connection is live, may write, and the person still
--     allows approving in the chat. Every other call returns false and changes nothing.
--     An earlier copy of this file had it without the content, as another function: that one goes.
drop function if exists public.oauth_chat_ticket_claim(text, uuid, uuid, uuid, uuid, uuid);
create or replace function public.oauth_chat_ticket_claim(
  p_ticket_hash text, p_user_id uuid, p_team_id uuid, p_connection_id uuid, p_upload_id uuid, p_group_id uuid, p_content_version text
)
returns boolean
language plpgsql security definer set search_path = ''
as $$
begin
  perform 1 from public.oauth_connections c
    where c.id = p_connection_id and c.user_id = p_user_id and c.team_id = p_team_id
      and c.allow_chat_approval and c.mode <> 'read'
      and c.revoked_at is null and c.expires_at > now()
      for share;   -- a disconnect at the same moment waits, or wins first
  if not found then
    return false;
  end if;

  update public.oauth_chat_tickets t
     set used_at = now()
   where t.ticket_hash = p_ticket_hash
     and t.user_id = p_user_id and t.team_id = p_team_id and t.connection_id = p_connection_id
     and t.upload_id is not distinct from p_upload_id
     and t.group_id is not distinct from p_group_id
     and t.content_version = p_content_version
     and t.used_at is null
     and t.expires_at > now();
  return found;
end;
$$;

revoke all on function public.oauth_approve(text, text, uuid, uuid, text, text, text, uuid[], text, text, int, int, int) from public, anon, authenticated;
revoke all on function public.oauth_redeem_code(text, text, text, text, text, text, text, int, int, int) from public, anon, authenticated;
revoke all on function public.oauth_refresh(text, text, text, text, text, int, int, int, int) from public, anon, authenticated;
revoke all on function public.oauth_access(text) from public, anon, authenticated;
revoke all on function public.oauth_chat_ticket_claim(text, uuid, uuid, uuid, uuid, uuid, text) from public, anon, authenticated;
grant execute on function public.oauth_approve(text, text, uuid, uuid, text, text, text, uuid[], text, text, int, int, int) to service_role;
grant execute on function public.oauth_redeem_code(text, text, text, text, text, text, text, int, int, int) to service_role;
grant execute on function public.oauth_refresh(text, text, text, text, text, int, int, int, int) to service_role;
grant execute on function public.oauth_access(text) to service_role;
grant execute on function public.oauth_chat_ticket_claim(text, uuid, uuid, uuid, uuid, uuid, text) to service_role;

commit;
