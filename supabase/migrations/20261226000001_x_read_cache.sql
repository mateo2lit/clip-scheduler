-- Remembers what was last read from X per connected account, for a few hours. X charges for each
-- post and reply read, so analytics and the comments inbox reuse the last answer (src/lib/xReadCache.ts).
--
-- Optional: without it, every visit reads X again, as before.
-- Apply by hand in the Supabase SQL editor. Safe to run twice.

create table if not exists public.x_read_cache (
  platform_account_id uuid not null references public.platform_accounts(id) on delete cascade,
  kind       text not null, -- what was read, e.g. "metrics:60d" or "comments:7d"
  payload    jsonb not null,
  fetched_at timestamptz not null default now(),
  primary key (platform_account_id, kind)
);

create index if not exists x_read_cache_fetched_at_idx on public.x_read_cache (fetched_at);

-- Server only: no policies, so nobody but the service role can read or write it.
alter table public.x_read_cache enable row level security;
revoke all on public.x_read_cache from anon, authenticated;
grant select, insert, update, delete on public.x_read_cache to service_role;
