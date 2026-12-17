-- Undoes 024_claim_stages.sql. Every claim stays claimed; only its stage,
-- the reminders and automatic release go.

begin;

do $$
begin
  -- Checked in two steps: cron.job only exists where pg_cron is on.
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    if exists (select 1 from cron.job where jobname = 'claim-reservations') then
      perform cron.unschedule('claim-reservations');
    end if;
  end if;
end;
$$;

drop function if exists public.process_claim_reservations(interval, interval);
drop function if exists public.set_claim_stage(uuid, text);
drop index if exists public.claims_pending_reservations_idx;
alter table public.claims drop constraint if exists claims_stage_check;
alter table public.claims
  drop column if exists auto_release,
  drop column if exists owner_notified_at,
  drop column if exists reminded_at,
  drop column if exists delivered_at,
  drop column if exists bought_at,
  drop column if exists stage;

commit;
