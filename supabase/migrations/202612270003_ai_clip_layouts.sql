create table if not exists public.ai_clip_layouts (
  team_id uuid primary key references public.teams(id) on delete cascade,
  layout jsonb not null
);
alter table public.ai_clip_layouts enable row level security;
revoke all on public.ai_clip_layouts from anon,authenticated;
grant select, insert, update, delete on public.ai_clip_layouts to service_role;
