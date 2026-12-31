-- Only narrows existing browser policies. Membership and content remain in place.
begin;
-- Give up rather than hold up live traffic behind a long query. Safe to run again.
set local lock_timeout = '5s';
create or replace function public.workspace_seat_paused(workspace text)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.team_members m join public.teams t on t.id = m.team_id
    where m.user_id = auth.uid() and m.team_id::text = workspace and m.role <> 'owner'
      and not (coalesce(t.plan,'') = 'team' and coalesce(t.plan_status,'') in ('active','trialing','past_due'))
  )
$$;
revoke all on function public.workspace_seat_paused(text) from public, anon;
grant execute on function public.workspace_seat_paused(text) to authenticated;

do $$
declare
  item record;
  scope text;
begin
  for item in
    select distinct n.nspname as ns, c.relname as tab
    from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where c.relkind in ('r','p') and c.relrowsecurity and (
      (n.nspname='public' and (c.relname='teams' or exists (
        select 1 from pg_attribute a where a.attrelid=c.oid and a.attname='team_id' and not a.attisdropped
      ))) or (n.nspname='storage' and c.relname='objects')
    )
  loop
    scope := case when item.ns='storage' then 'split_part(name, ''/'', 1)'
                  when item.tab='teams' then 'id::text' else 'team_id::text' end;
    execute format('drop policy if exists workspace_seat on %I.%I',item.ns,item.tab);
    execute format('create policy workspace_seat on %I.%I as restrictive for all to authenticated
      using (not public.workspace_seat_paused(%s)) with check (not public.workspace_seat_paused(%s))',
      item.ns,item.tab,scope,scope);
  end loop;
end $$;
commit;
