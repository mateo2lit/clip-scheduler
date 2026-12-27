-- Remembers which ad, link or site each new workspace came from, for the owner's /admin/sources
-- page (src/lib/saveSignupSource.ts). A row without values means "signed up, source unknown"; no
-- row means the workspace is older than this table.
--
-- Optional: sign-ups work without it, their source is just not saved.
-- Apply by hand in the Supabase SQL editor. Safe to run twice.

create table if not exists public.signup_sources (
  team_id    uuid primary key references public.teams(id) on delete cascade,
  source     text, -- utm_source, or the ad platform when the link only had its click id
  medium     text,
  campaign   text,
  content    text,
  term       text,
  referrer   text, -- host name only
  landing    text, -- path only
  created_at timestamptz not null default now()
);

-- Server only: no policies, so nobody but the service role can read or write it.
alter table public.signup_sources enable row level security;
revoke all on public.signup_sources from anon, authenticated;
grant select, insert, update, delete on public.signup_sources to service_role;
