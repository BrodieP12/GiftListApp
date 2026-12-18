-- 026_occasions.sql
-- Occasions (#19, #20, #34): a list can have the day it's for.
--
-- - lists.occasion_kind / occasion_date: what and when ("birthday" on
--   2027-03-02). Both or neither. occasion_repeats: it comes round every year
--   (birthdays, Christmas); the countdown and reminders then aim at the next
--   one. occasion_reminders: the owner's choice to remind people on the list.
-- - next_occasion_date(): the next time the day comes round, from a date.
--   29 February falls on the 28th in other years.
-- - process_occasion_reminders(): run daily by pg_cron. Two weeks and three
--   days before the day, everyone the list is shared with who hasn't claimed
--   anything on it gets one push each ("Sam's 30th is in 2 weeks"). The owner
--   never gets one, and never learns who did. occasion_reminders_sent stops
--   repeats, and starts afresh for next year's date.
-- - The app reads and writes the new columns through the lists table, which
--   already lets only the owner change a list (RLS).

begin;

alter table public.lists
  add column if not exists occasion_kind text,
  add column if not exists occasion_date date,
  add column if not exists occasion_repeats boolean not null default false,
  add column if not exists occasion_reminders boolean not null default true;

alter table public.lists drop constraint if exists lists_occasion_check;
alter table public.lists add constraint lists_occasion_check
  check ((occasion_kind is null) = (occasion_date is null)
    and (occasion_kind is null
      or occasion_kind in ('birthday', 'christmas', 'wedding', 'baby', 'anniversary', 'other')));

-- The next time an occasion on p_date comes round, on or after p_today.
create or replace function public.next_occasion_date(p_date date, p_repeats boolean, p_today date default current_date)
returns date
language plpgsql
immutable
set search_path = ''
as $$
declare
  v_year int;
  v_next date;
begin
  if p_date is null then
    return null;
  end if;
  if not coalesce(p_repeats, false) or p_date >= p_today then
    return p_date;
  end if;
  v_year := extract(year from p_today)::int;
  loop
    -- make_date fails on 29 Feb in a non-leap year: use the 28th then.
    begin
      v_next := make_date(v_year, extract(month from p_date)::int, extract(day from p_date)::int);
    exception when others then
      v_next := make_date(v_year, 2, 28);
    end;
    exit when v_next >= p_today;
    v_year := v_year + 1;
  end loop;
  return v_next;
end;
$$;
grant execute on function public.next_occasion_date(date, boolean, date) to authenticated;

-- Who was reminded about which occasion, so nobody is reminded twice.
create table if not exists public.occasion_reminders_sent (
  list_id uuid not null references public.lists (id) on delete cascade,
  user_id uuid not null references public.profiles (id) on delete cascade,
  occasion_on date not null,
  days_before int not null,
  sent_at timestamptz not null default now(),
  primary key (list_id, user_id, occasion_on, days_before)
);
-- Server only: no policies, so the app can neither read nor write it.
alter table public.occasion_reminders_sent enable row level security;
revoke all on public.occasion_reminders_sent from anon, authenticated;

-- How a reminder names the occasion: the list's title for most, with the
-- owner's first name for birthdays ("Sam's birthday").
create or replace function public.occasion_label(p_list_title text, p_kind text, p_owner uuid)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select case
    when p_kind = 'birthday' then coalesce(
      (select nullif(trim(p.given_name), '') from public.profiles p where p.id = p_owner),
      public.push_display_name(p_owner)) || '’s birthday'
    when p_kind = 'christmas' then coalesce(nullif(trim(p_list_title), ''), 'Christmas')
    else coalesce(nullif(trim(p_list_title), ''), 'The big day')
  end
$$;
revoke all on function public.occasion_label(text, text, uuid) from public, anon, authenticated;

create or replace function public.process_occasion_reminders(p_today date default current_date)
returns int
language plpgsql
security definer
set search_path = ''
as $$
declare
  r record;
  v_sent int := 0;
  v_recipients uuid[];
  v_unclaimed int;
  v_when text;
begin
  for r in
    select l.id, l.title, l.owner_id, l.occasion_kind,
           public.next_occasion_date(l.occasion_date, l.occasion_repeats, p_today) as next_on
    from public.lists l
    where l.occasion_date is not null
      and l.occasion_reminders
      and not coalesce(l.is_archived, false)
  loop
    continue when (r.next_on - p_today) not in (14, 3);

    -- People the list is shared with, who have claimed nothing on it and
    -- haven't had this reminder yet.
    select coalesce(array_agg(m.user_id), '{}')
    into v_recipients
    from public.list_members m
    where m.list_id = r.id
      and m.role = 'member'
      and m.user_id <> r.owner_id
      and not exists (
        select 1 from public.claims c
        join public.items i on i.id = c.item_id
        where i.list_id = r.id and c.claimed_by = m.user_id
      )
      and not exists (
        select 1 from public.occasion_reminders_sent s
        where s.list_id = r.id and s.user_id = m.user_id
          and s.occasion_on = r.next_on and s.days_before = r.next_on - p_today
      );

    continue when cardinality(v_recipients) = 0;

    insert into public.occasion_reminders_sent (list_id, user_id, occasion_on, days_before)
    select r.id, unnest(v_recipients), r.next_on, r.next_on - p_today
    on conflict do nothing;

    select count(*) into v_unclaimed
    from public.items i
    where i.list_id = r.id
      and not exists (select 1 from public.claims c where c.item_id = i.id);

    v_when := case r.next_on - p_today when 14 then 'in 2 weeks' else 'in 3 days' end;
    v_sent := v_sent + cardinality(v_recipients);

    begin
      perform public.send_push(
        v_recipients,
        'occasion_reminder',
        public.push_clip(public.occasion_label(r.title, r.occasion_kind, r.owner_id) || ' is ' || v_when),
        case
          when v_unclaimed = 0 then 'Everything on the list has been claimed. Plan something together?'
          when v_unclaimed = 1 then '1 gift on the list is still unclaimed. Take a look?'
          else v_unclaimed || ' gifts on the list are still unclaimed. Take a look?'
        end,
        jsonb_build_object(
          'eventType', 'occasion_reminder',
          'listId', r.id,
          'ownerId', r.owner_id
        )
      );
    exception when others then
      raise warning 'process_occasion_reminders: push failed: %', sqlerrm;
    end;
  end loop;

  -- Old records are no use once their day has passed.
  delete from public.occasion_reminders_sent where occasion_on < p_today - 30;

  return v_sent;
end;
$$;
revoke all on function public.process_occasion_reminders(date) from public, anon, authenticated;

-- Daily, where pg_cron is on. Scheduling by name replaces an earlier schedule.
do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.schedule(
      'occasion-reminders',
      '7 16 * * *',
      'select public.process_occasion_reminders()'
    );
  end if;
end;
$$;

commit;
