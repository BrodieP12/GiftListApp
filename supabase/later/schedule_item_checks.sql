-- schedule_item_checks.sql
--
-- Schedules the dead-link and price checks (migration 022). Not applied by
-- the deploy workflow: run it once, by hand, in the Supabase SQL editor,
-- after these steps.
--
-- 1. Make a long random secret (e.g. `openssl rand -hex 32`).
-- 2. Nothing to do: the functions read the secret from Vault (migration
--    031). A CRON_SECRET Edge Function secret, if you set one, wins and must
--    then match. Until either exists, both functions refuse every request.
-- 3. In the SQL editor, save the secret and the project's URL in Vault:
--      select vault.create_secret('<the secret>', 'cron_secret');
--      select vault.create_secret('https://<project-ref>.supabase.co', 'project_url');
-- 4. Enable the pg_cron extension (Database > Extensions), then run this file.
--
-- Links are checked hourly in small batches (each link about weekly), and
-- watched prices every 2 hours (each item about daily). Check runs under
-- Integrations > Cron, and results with:
--   select * from net._http_response order by created desc limit 10;
--
-- To stop: select cron.unschedule('check-item-links'); select cron.unschedule('check-prices');

create extension if not exists pg_cron;

select cron.schedule(
  'check-item-links',
  '17 * * * *',
  $$
  select net.http_post(
    url := (select decrypted_secret from vault.decrypted_secrets where name = 'project_url') || '/functions/v1/check-item-links',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-cron-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'cron_secret')
    ),
    body := '{"limit": 60}'::jsonb,
    timeout_milliseconds := 120000
  );
  $$
);

select cron.schedule(
  'check-prices',
  '43 */2 * * *',
  $$
  select net.http_post(
    url := (select decrypted_secret from vault.decrypted_secrets where name = 'project_url') || '/functions/v1/check-prices',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-cron-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'cron_secret')
    ),
    body := '{"limit": 60}'::jsonb,
    timeout_milliseconds := 120000
  );
  $$
);
