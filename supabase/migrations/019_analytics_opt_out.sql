-- 019_analytics_opt_out.sql
--
-- profiles.analytics_opt_out: the user turned off "Share usage data"
-- (Settings › Privacy), so the app sends PostHog no events for them.
--   false = usage data is shared (the default)
--   true  = turned off
-- Accounts of children under 13 (is_minor) are never tracked, whatever this
-- says; the app checks is_minor itself.
--
-- Safe for every shipped app: older builds never read or write this column.
--
-- Undo: supabase/rollbacks/019_rollback.sql

begin;

alter table public.profiles
  add column if not exists analytics_opt_out boolean not null default false;

comment on column public.profiles.analytics_opt_out is
  'The user turned off sharing usage data (PostHog analytics). Under-13 accounts are never tracked regardless.';

commit;
