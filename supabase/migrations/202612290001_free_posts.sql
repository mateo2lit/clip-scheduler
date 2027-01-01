-- One reservation per destination. Keep successes even after a post is removed.
begin;
-- Give up rather than hold up live traffic behind a long query. Safe to run again.
set local lock_timeout = '5s';
create table if not exists public.free_post_slots (
  team_id uuid not null references public.teams(id) on delete cascade,
  post_id uuid primary key,
  batch text not null,
  account_id uuid not null,
  opened_at timestamptz not null default clock_timestamp(),
  delivered boolean not null default false,
  unique(team_id, batch, account_id)
);
alter table public.free_post_slots enable row level security;
revoke all on public.free_post_slots from public, anon, authenticated;
grant select on public.free_post_slots to service_role;

create or replace function public.reserve_free_post() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  batch_key text;
  first_at timestamptz;
  slot public.free_post_slots%rowtype;
  payload jsonb;
  retrying boolean := false;
begin
  if tg_op = 'DELETE' then
    delete from public.free_post_slots where post_id = old.id and not delivered;
    return old;
  end if;
  if new.status = 'posted' then
    update public.free_post_slots set delivered = true where post_id = new.id;
    return new;
  end if;
  if new.status in ('failed','draft','cancelled','canceled') then
    delete from public.free_post_slots where post_id = new.id and not delivered;
    return new;
  end if;
  -- Rechecking an existing upload goes straight from failed to ig_processing.
  if new.status not in ('scheduled','posting','processing','ig_processing') or new.team_id is null then return new; end if;
  -- Disconnecting an account clears this column on posts still being processed.
  -- The slot stays with the account it was reserved for, so another account
  -- can't take it over, and a post without an account can't be published.
  if tg_op = 'UPDATE' and new.platform_account_id is null then return new; end if;
  -- Hold the workspace row until the entire write commits, including on retry.
  -- Not "for update": every insert already holds a key share on this row through
  -- its foreign key, so two inserts at once would each wait for the other.
  perform 1 from public.teams t where t.id = new.team_id and coalesce(t.plan_status,'inactive') = 'inactive'
    and t.stripe_subscription_id is null and t.trial_ends_at is null for no key update;
  if not found then return new; end if;

  -- A failed destination releases its reservation. A retry of that same post
  -- can rejoin its original batch later, even if another destination succeeded
  -- days ago. It cannot add an account or move to another video or batch.
  if tg_op = 'UPDATE' and old.status = 'failed' then
    if row(old.id, old.team_id, old.group_id, old.upload_id, old.provider, old.platform_account_id)
       is distinct from row(new.id, new.team_id, new.group_id, new.upload_id, new.provider, new.platform_account_id) then
      raise exception 'free_post_changed';
    end if;
    retrying := true;
  end if;

  payload := to_jsonb(new);
  if new.provider = 'x' and concat_ws(' ',new.title,new.description,
      payload->>'text_post_content', payload->'x_settings'->>'description_override')
      ~* '(https?[:/]|www[.]|[[:alnum:]-]+[.。．][[:alpha:]]{2,})' then
    raise exception 'free_x_link';
  end if;
  -- A video or a text sent to several accounts together is one batch. Text posts have no upload.
  batch_key := case when new.upload_id is null then 'text:' || coalesce(new.group_id::text,new.id::text)
    else coalesce(new.group_id::text,new.id::text) || ':' || new.upload_id::text end;
  select * into slot from public.free_post_slots where post_id = new.id;
  if found then
    if slot.delivered or slot.team_id <> new.team_id or slot.batch <> batch_key
      or slot.account_id is distinct from new.platform_account_id then
      raise exception 'free_post_changed';
    end if;
    return new;
  end if;
  select min(opened_at) into first_at from public.free_post_slots
    where team_id = new.team_id and batch = batch_key;
  if first_at is null then
    if (select count(distinct batch) from public.free_post_slots where team_id = new.team_id) >= 3 then
      raise exception 'free_posts_used';
    end if;
  elsif not retrying and first_at < clock_timestamp() - interval '5 minutes' then
    raise exception 'free_post_changed';
  end if;
  insert into public.free_post_slots(team_id, post_id, batch, account_id, opened_at)
    values (new.team_id, new.id, batch_key, new.platform_account_id, coalesce(first_at,clock_timestamp()))
    on conflict (team_id, batch, account_id) do nothing;
  if not found then raise exception 'free_post_duplicate'; end if;
  return new;
end $$;
revoke all on function public.reserve_free_post() from public, anon, authenticated;
drop trigger if exists reserve_free_post on public.scheduled_posts;
create trigger reserve_free_post after insert or update or delete on public.scheduled_posts
  for each row execute function public.reserve_free_post();
commit;
