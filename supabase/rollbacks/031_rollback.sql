-- Undoes 031_cron_secret_from_vault.sql. The scheduled checks then need a
-- CRON_SECRET Edge Function secret again.

begin;
drop function if exists public.cron_secret();
commit;
