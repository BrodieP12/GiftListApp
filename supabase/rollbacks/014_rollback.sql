-- Undoes 014_auto_refine_details.sql: removes the Refine settings. Apps that
-- write them (1.0.20 update 1 and later) then fail to save list settings and
-- the Refine switch, so roll the app back first.

begin;

alter table public.lists drop column if exists auto_refine_details;
alter table public.profiles drop column if exists auto_refine_details;

commit;
