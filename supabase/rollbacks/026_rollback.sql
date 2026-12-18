-- Undoes 026_occasions.sql. Lists lose their occasion dates.

begin;

do $$
begin
  -- Checked in two steps: cron.job only exists where pg_cron is on.
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    if exists (select 1 from cron.job where jobname = 'occasion-reminders') then
      perform cron.unschedule('occasion-reminders');
    end if;
  end if;
end;
$$;

drop function if exists public.process_occasion_reminders(date);
drop function if exists public.occasion_label(text, text, uuid);
drop table if exists public.occasion_reminders_sent;
drop function if exists public.next_occasion_date(date, boolean, date);
alter table public.lists drop constraint if exists lists_occasion_check;
alter table public.lists
  drop column if exists occasion_reminders,
  drop column if exists occasion_repeats,
  drop column if exists occasion_date,
  drop column if exists occasion_kind;

commit;
