-- Apply after open projects finish. Existing projects are left intact.
create unique index if not exists ai_clip_jobs_one_active_per_team
  on public.ai_clip_jobs (team_id)
  where status in ('pending','uploading','transcribing','detecting','cutting');

-- Older workers can finish after a project was cancelled.
create or replace function public.ai_clip_keep_terminal() returns trigger
language plpgsql set search_path = '' as $$
begin
  if old.status in ('failed','done') and new.status is distinct from old.status then
    return null;
  end if;
  return new;
end $$;
drop trigger if exists ai_clip_keep_terminal on public.ai_clip_jobs;
create trigger ai_clip_keep_terminal before update of status on public.ai_clip_jobs
  for each row execute function public.ai_clip_keep_terminal();
