-- Recommended indexes for the hot queries (scheduled_posts, uploads).
--
-- HOW TO RUN: by hand, in the Supabase SQL Editor, ONE STATEMENT AT A TIME. `create index
-- concurrently` cannot run inside a transaction, and the editor wraps a multi-statement run in one.
-- Concurrently builds do not lock writes, so the worker keeps posting while they run.
--
-- This file is deliberately NOT in supabase/migrations (that folder is applied automatically).
--
-- FIRST, see what already exists, and skip any statement whose columns an existing index already
-- covers in the same order (under any name):
--
--   select tablename, indexname, indexdef
--   from pg_indexes
--   where schemaname = 'public' and tablename in ('scheduled_posts', 'uploads')
--   order by tablename, indexname;
--
-- Names that migrations already use are reused below (idx_scheduled_posts_group_id,
-- idx_scheduled_posts_upload_id_api), so `if not exists` skips them when present.
-- Plain (not partial) indexes on purpose: the app's queries pass their filter values as
-- parameters, and a partial index's condition is not always matched against those.
--
-- If a concurrent build fails it leaves an INVALID index behind: drop it
-- (`drop index concurrently <name>;`) and run the statement again.
-- Afterwards: `analyze scheduled_posts; analyze uploads;`

-- Worker due-post query (src/app/api/worker/run-scheduled/route.ts): status in ('scheduled'[, 'failed'])
-- and scheduled_for <= now, order by scheduled_for. Also the stuck-posts alert
-- (src/app/api/health/stuck-posts/route.ts): status = 'scheduled' and scheduled_for < cutoff, order by scheduled_for.
create index concurrently if not exists idx_scheduled_posts_status_scheduled_for
  on scheduled_posts (status, scheduled_for);

-- Worker stuck-posting sweep (run-scheduled/route.ts): status = 'posting' and ig_container_created_at < now - 15 min.
-- Worker processing pass (run-scheduled/route.ts): status = 'ig_processing' and provider in (...),
-- order by ig_container_created_at asc nulls first, id, limit 5.
create index concurrently if not exists idx_scheduled_posts_status_container_created
  on scheduled_posts (status, ig_container_created_at asc nulls first, id);

-- Per-team lists: Scheduled page (src/app/scheduled/page.tsx: team_id, status in (...), order by scheduled_for),
-- Calendar (src/app/calendar/page.tsx: team_id, status in (...), scheduled_for in the visible range, order by scheduled_for),
-- Dashboard counts (src/app/dashboard/page.tsx: team_id and status).
create index concurrently if not exists idx_scheduled_posts_team_status_scheduled_for
  on scheduled_posts (team_id, status, scheduled_for);

-- Posted page (src/app/posted/page.tsx): team_id, status = 'posted', order by posted_at desc.
create index concurrently if not exists idx_scheduled_posts_team_status_posted_at
  on scheduled_posts (team_id, status, posted_at desc);

-- Group lookups (group_id = ?): worker group summary (run-scheduled/route.ts checkAndNotifyGroup),
-- src/app/api/scheduled-posts/create/route.ts, src/lib/services/posts.ts.
-- Same name as supabase/migrations/20260217_grouped_posts_and_notifications.sql.
create index concurrently if not exists idx_scheduled_posts_group_id
  on scheduled_posts (group_id);

-- Posts by upload: worker file cleanup (run-scheduled/route.ts checkAndMaybeDeleteFile: upload_id = ?),
-- nightly cleanup (src/app/api/worker/refresh-tokens/route.ts: upload_id in (...)).
-- Same name as supabase/migrations/20261209_api_v1.sql.
create index concurrently if not exists idx_scheduled_posts_upload_id_api
  on scheduled_posts (upload_id);

-- Storage in use per team (src/lib/services/limits.ts and src/app/api/uploads/create/route.ts):
-- team_id = ? and storage_deleted = false (limits.ts pages it in id order).
create index concurrently if not exists idx_uploads_team_storage_deleted
  on uploads (team_id, storage_deleted, id);

-- Nightly cleanup scan (refresh-tokens/route.ts): storage_deleted = false and id > last id, order by id.
create index concurrently if not exists idx_uploads_storage_deleted_id
  on uploads (storage_deleted, id);
