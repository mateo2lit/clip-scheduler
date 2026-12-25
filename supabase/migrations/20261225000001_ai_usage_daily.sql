-- Daily use of the AI writing tools (captions, hashtags, scores, insights) per person.
--
-- Optional: without it, src/lib/aiGuard.ts counts in each server's memory instead. That still
-- slows a runaway script down, but the count restarts with every new server instance.
-- Apply by hand in the Supabase SQL editor. Safe to run twice.

create table if not exists public.ai_usage_daily (
  user_id uuid not null references auth.users(id) on delete cascade,
  day     date not null,
  action  text not null,
  uses    int  not null default 0,
  primary key (user_id, day, action)
);

-- Server only: no policies, so nobody but the service role can read or write it.
alter table public.ai_usage_daily enable row level security;
revoke all on public.ai_usage_daily from anon, authenticated;

-- Adds one use and returns the total for today (UTC). One statement, so parallel requests are all
-- counted. Also drops this person's rows from more than 30 days ago on their first use of a day.
create or replace function public.ai_usage_hit(p_user_id uuid, p_action text)
returns int
language plpgsql
set search_path = ''
as $$
declare
  v_day  date := (now() at time zone 'utc')::date;
  v_uses int;
begin
  insert into public.ai_usage_daily as d (user_id, day, action, uses)
  values (p_user_id, v_day, p_action, 1)
  on conflict (user_id, day, action) do update set uses = d.uses + 1
  returning d.uses into v_uses;

  if v_uses = 1 then
    delete from public.ai_usage_daily where user_id = p_user_id and day < v_day - 30;
  end if;

  return v_uses;
end;
$$;

revoke all on function public.ai_usage_hit(uuid, text) from public, anon, authenticated;
grant execute on function public.ai_usage_hit(uuid, text) to service_role;
