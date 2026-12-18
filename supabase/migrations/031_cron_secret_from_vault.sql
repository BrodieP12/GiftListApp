-- 031_cron_secret_from_vault.sql
--
-- Lets the scheduled check-item-links and check-prices Edge Functions read
-- the scheduler's secret from Supabase Vault ('cron_secret', the same value
-- pg_cron sends them; see supabase/later/schedule_item_checks.sql), so it
-- no longer has to be copied into an Edge Function secret by hand. A
-- CRON_SECRET Edge Function secret, when set, still wins.
--
-- Only the service role (the Edge Functions) can call it. Null when there is
-- no such secret: the functions then refuse every request.
--
-- Undo: supabase/rollbacks/031_rollback.sql

begin;

create or replace function public.cron_secret()
returns text
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_secret text;
begin
  select s.decrypted_secret into v_secret
  from vault.decrypted_secrets s
  where s.name = 'cron_secret'
  limit 1;
  return v_secret;
exception when others then
  return null;
end;
$$;

revoke all on function public.cron_secret() from public, anon, authenticated;
grant execute on function public.cron_secret() to service_role;

commit;
