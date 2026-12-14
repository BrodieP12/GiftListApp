-- 014_auto_refine_details.sql
--
-- Settings for "Refine": cleaning up the name and description read from a
-- store link (refine-item-details Edge Function).
--
-- - profiles.auto_refine_details: refine automatically every time details
--   are filled in from a link, for all of the user's lists.
--     null  = not chosen yet (the app asks once, after the first Refine)
--     true  = on
--     false = off
-- - lists.auto_refine_details: the same choice for one list.
--     null  = use the account setting
--     true / false = this list's own choice
--
-- Safe for every shipped app: older builds never read or write these
-- columns, and both start out null.
--
-- Undo: supabase/rollbacks/014_rollback.sql

begin;

alter table public.profiles
  add column if not exists auto_refine_details boolean;

alter table public.lists
  add column if not exists auto_refine_details boolean;

comment on column public.profiles.auto_refine_details is
  'Refine link details automatically on all lists: null = not chosen yet, true = on, false = off.';
comment on column public.lists.auto_refine_details is
  'Refine link details automatically on this list: null = use the account setting.';

commit;
