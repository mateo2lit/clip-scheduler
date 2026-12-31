-- Server timestamps keep browser clocks out of the measurements.
create table if not exists public.ai_clip_timings (
  job_id uuid not null references public.ai_clip_jobs(id) on delete cascade,
  stage text not null,
  reached_at timestamptz not null default clock_timestamp(),
  primary key (job_id,stage)
);
alter table public.ai_clip_timings enable row level security;
revoke all on public.ai_clip_timings from anon, authenticated;
grant select on public.ai_clip_timings to service_role;
create or replace function public.record_clip_progress() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.ai_clip_timings(job_id,stage) values (new.id, new.status) on conflict do nothing;
  if coalesce(array_length(new.result_upload_ids,1),0)>0 then
    insert into public.ai_clip_timings(job_id,stage) values
      (new.id,'first_playable'), (new.id,'clip_'||array_length(new.result_upload_ids,1))
    on conflict do nothing;
  end if;
  return new;
end $$;
drop trigger if exists record_clip_progress on public.ai_clip_jobs;
create trigger record_clip_progress after insert or update of status,result_upload_ids on public.ai_clip_jobs
  for each row execute function public.record_clip_progress();
