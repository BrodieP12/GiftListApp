-- 035_member_dates.sql
-- Different days with different people: a list's occasion can be celebrated
-- with someone on another day (Christmas with Jo on 10 January).
--
-- - list_members.celebrate_on: that person's day; null means the list's own.
--   It belongs to the occasion within 182 days of it, so for a yearly list it
--   applies once and the next year starts from the list's day again. Only the
--   owner sets it, with set_member_date(); the owner and that person can read
--   it (the table's existing RLS).
-- - Reminders (026) count down to each person's own day.
-- - Who gave what (027) opens person by person, the day AFTER their day. It
--   used to open on the day itself. Until then nothing says whether that
--   person has claimed anything.
--
-- get_gift_givers(), set_gift_thanked() and send_thank_you() keep their
-- signatures, so installed app versions keep working.
-- Undo: supabase/rollbacks/035_rollback.sql

begin;

alter table public.list_members add column if not exists celebrate_on date;

-- The day an occasion falling on p_on is celebrated with someone.
create or replace function public.celebration_day(p_on date, p_celebrate_on date)
returns date
language sql
immutable
set search_path = ''
as $$
  select case when abs(p_celebrate_on - p_on) <= 182 then p_celebrate_on else p_on end
$$;

-- The next day someone celebrates, on or after p_today; null once a one-off has passed.
create or replace function public.next_celebration(p_date date, p_repeats boolean, p_celebrate_on date, p_today date)
returns date
language sql
immutable
set search_path = ''
as $$
  select min(d.day)
  from (values
    (public.last_occasion_date(p_date, p_repeats, p_today - 1)),
    (public.next_occasion_date(p_date, p_repeats, p_today)),
    -- For someone who celebrates early: their day has gone, the occasion hasn't.
    (public.next_occasion_date(p_date, p_repeats, public.next_occasion_date(p_date, p_repeats, p_today) + 1))
  ) o (occasion_on)
  cross join lateral (select public.celebration_day(o.occasion_on, p_celebrate_on) as day) d
  where d.day >= p_today
$$;

-- The latest occasion whose celebration with someone is over (o_on), and the
-- day it was (o_day); nulls if there is none, or if they are still to
-- celebrate the list's most recent occasion.
create or replace function public.past_celebration(
  p_date date, p_repeats boolean, p_celebrate_on date, p_today date, out o_on date, out o_day date)
language sql
immutable
set search_path = ''
as $$
  select o.occasion_on, d.day
  from (values
    (public.next_occasion_date(p_date, p_repeats, p_today)),
    (public.last_occasion_date(p_date, p_repeats, p_today - 1))
  ) o (occasion_on)
  cross join lateral (select public.celebration_day(o.occasion_on, p_celebrate_on) as day) d
  where d.day < p_today
  order by o.occasion_on desc
  limit 1
$$;

-- Sets (or with null, clears) the day the caller celebrates with someone on their list.
create or replace function public.set_member_date(p_list_id uuid, p_user_id uuid, p_date date)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.list_members m
  set celebrate_on = p_date
  where m.list_id = p_list_id and m.user_id = p_user_id and m.role = 'member'
    and exists (select 1 from public.lists l where l.id = p_list_id and l.owner_id = auth.uid());
  if not found then
    raise exception 'Could not change the date for this person' using errcode = '42501';
  end if;
end;
$$;
revoke all on function public.set_member_date(uuid, uuid, date) from public, anon;
grant execute on function public.set_member_date(uuid, uuid, date) to authenticated;

-- As 026, but each person is reminded before their own day.
create or replace function public.process_occasion_reminders(p_today date default current_date)
returns int
language plpgsql
security definer
set search_path = ''
as $$
declare
  r record;
  v_sent int := 0;
  v_unclaimed int;
  v_when text;
  v_label text;
begin
  for r in
    -- People the list is shared with, who have claimed nothing on it and
    -- haven't had this reminder yet, grouped by the day they celebrate.
    select l.id, l.title, l.owner_id, l.occasion_kind, n.next_on, n.own_day,
           array_agg(m.user_id) as recipients
    from public.lists l
    join public.list_members m on m.list_id = l.id and m.role = 'member' and m.user_id <> l.owner_id
    cross join lateral (
      select c.next_on,
             c.next_on <> public.next_occasion_date(l.occasion_date, l.occasion_repeats, p_today) as own_day
      from (select public.next_celebration(l.occasion_date, l.occasion_repeats, m.celebrate_on, p_today) as next_on) c
    ) n
    where l.occasion_date is not null
      and l.occasion_reminders
      and not coalesce(l.is_archived, false)
      and n.next_on - p_today in (14, 3)
      and not exists (
        select 1 from public.claims c
        join public.items i on i.id = c.item_id
        where i.list_id = l.id and c.claimed_by = m.user_id
      )
      and not exists (
        select 1 from public.occasion_reminders_sent s
        where s.list_id = l.id and s.user_id = m.user_id
          and s.occasion_on = n.next_on and s.days_before = n.next_on - p_today
      )
    group by l.id, l.title, l.owner_id, l.occasion_kind, n.next_on, n.own_day
  loop
    insert into public.occasion_reminders_sent (list_id, user_id, occasion_on, days_before)
    select r.id, unnest(r.recipients), r.next_on, r.next_on - p_today
    on conflict do nothing;

    select count(*) into v_unclaimed
    from public.items i
    where i.list_id = r.id
      and not exists (select 1 from public.claims c where c.item_id = i.id);

    v_when := case r.next_on - p_today when 14 then 'in 2 weeks' else 'in 3 days' end;
    v_sent := v_sent + cardinality(r.recipients);

    begin
      v_label := public.occasion_label(r.title, r.occasion_kind, r.owner_id);
      -- "Christmas with Sam is in 3 days", as it isn't everyone's Christmas.
      if r.own_day and r.occasion_kind <> 'birthday' then
        v_label := v_label || ' with ' || coalesce(
          (select nullif(trim(p.given_name), '') from public.profiles p where p.id = r.owner_id),
          public.push_display_name(r.owner_id));
      end if;
      perform public.send_push(
        r.recipients,
        'occasion_reminder',
        public.push_clip(v_label || ' is ' || v_when),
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

-- The latest occasion the caller has finished celebrating with anyone on
-- their list (or, for the list's own day, that has passed).
create or replace function public.revealed_occasion(p_list_id uuid)
returns date
language sql
stable
security definer
set search_path = ''
as $$
  select max(c.o_on)
  from public.lists l
  cross join lateral (
    select null::date as celebrate_on
    union
    select m.celebrate_on from public.list_members m where m.list_id = l.id and m.role = 'member'
  ) d
  cross join lateral public.past_celebration(l.occasion_date, l.occasion_repeats, d.celebrate_on, current_date) c
  where l.id = p_list_id and l.owner_id = auth.uid()
$$;
revoke all on function public.revealed_occasion(uuid) from public, anon, authenticated;

-- Who gave what, for the owner: each person's gifts once their day is over.
create or replace function public.get_gift_givers(p_list_id uuid)
returns table (
  item_id uuid, item_name text, image_uri text,
  giver_id uuid, giver_name text,
  occasion_on date, thanked_at timestamptz, message text
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_on date := public.revealed_occasion(p_list_id);
begin
  if v_on is null then
    raise exception 'Gifts are shown after the day' using errcode = '42501';
  end if;
  return query
    select i.id, i.name, i.image_uri,
           c.claimed_by,
           coalesce(nullif(trim(p.given_name), ''), p.display_name),
           v_on, t.thanked_at, t.message
    from public.claims c
    join public.items i on i.id = c.item_id
    join public.lists l on l.id = i.list_id
    left join public.list_members m on m.list_id = l.id and m.user_id = c.claimed_by
    cross join lateral public.past_celebration(l.occasion_date, l.occasion_repeats, m.celebrate_on, current_date) d
    left join public.profiles p on p.id = c.claimed_by
    left join public.gift_thanks t
      on t.list_id = p_list_id and t.item_id = i.id and t.occasion_on = v_on
    where i.list_id = p_list_id
      and d.o_on = v_on
      and c.claimed_at < d.o_day + 1
    order by i.name;
end;
$$;
revoke all on function public.get_gift_givers(uuid) from public, anon;
grant execute on function public.get_gift_givers(uuid) to authenticated;

-- The claimer of a revealed gift, or an error: exactly the gifts get_gift_givers() shows.
create or replace function public.revealed_giver(p_list_id uuid, p_item_id uuid, out o_on date, out o_giver uuid, out o_item text)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  select g.occasion_on, g.giver_id, g.item_name into o_on, o_giver, o_item
  from public.get_gift_givers(p_list_id) g
  where g.item_id = p_item_id;
  if o_giver is null then
    raise exception 'Nobody gave that gift' using errcode = '42501';
  end if;
end;
$$;
revoke all on function public.revealed_giver(uuid, uuid) from public, anon, authenticated;

commit;
