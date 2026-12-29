-- Optional batch conversion. No schema change to the connected accounts table.
begin;
create or replace function public.convert_saved_login(account uuid, previous jsonb, replacement jsonb)
returns boolean language plpgsql security invoker set search_path = '' as $$
begin
  if not (coalesce(previous, '{}'::jsonb) ?& array['access_token','refresh_token','page_access_token'])
     or not (coalesce(replacement, '{}'::jsonb) ?& array['access_token','refresh_token','page_access_token']) then
    return false;
  end if;
  update public.platform_accounts set
    access_token = replacement->>'access_token',
    refresh_token = replacement->>'refresh_token',
    page_access_token = replacement->>'page_access_token'
  where id = account
    and access_token is not distinct from (previous->>'access_token')
    and refresh_token is not distinct from (previous->>'refresh_token')
    and page_access_token is not distinct from (previous->>'page_access_token');
  return found;
end $$;
revoke all on function public.convert_saved_login(uuid,jsonb,jsonb) from public, anon, authenticated;
grant execute on function public.convert_saved_login(uuid,jsonb,jsonb) to service_role;
commit;
