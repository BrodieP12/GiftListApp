-- Undoes 035_member_dates.sql: the days set for particular people go, and
-- reminders and "Who gave what" follow the list's own day again (the
-- functions below are 026's and 027's).

begin;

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

create or replace function public.revealed_occasion(p_list_id uuid)
returns date
language sql
stable
security definer
set search_path = ''
as $$
  select public.last_occasion_date(l.occasion_date, l.occasion_repeats, current_date)
  from public.lists l
  where l.id = p_list_id and l.owner_id = auth.uid()
$$;
revoke all on function public.revealed_occasion(uuid) from public, anon, authenticated;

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
    left join public.profiles p on p.id = c.claimed_by
    left join public.gift_thanks t
      on t.list_id = p_list_id and t.item_id = i.id and t.occasion_on = v_on
    where i.list_id = p_list_id
      and c.claimed_at < v_on + 1
    order by i.name;
end;
$$;
revoke all on function public.get_gift_givers(uuid) from public, anon;
grant execute on function public.get_gift_givers(uuid) to authenticated;

create or replace function public.revealed_giver(p_list_id uuid, p_item_id uuid, out o_on date, out o_giver uuid, out o_item text)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  o_on := public.revealed_occasion(p_list_id);
  if o_on is null then
    raise exception 'Gifts are shown after the day' using errcode = '42501';
  end if;
  select c.claimed_by, i.name into o_giver, o_item
  from public.claims c join public.items i on i.id = c.item_id
  where c.item_id = p_item_id and i.list_id = p_list_id and c.claimed_at < o_on + 1;
  if o_giver is null then
    raise exception 'Nobody gave that gift' using errcode = '42501';
  end if;
end;
$$;
revoke all on function public.revealed_giver(uuid, uuid) from public, anon, authenticated;

drop function if exists public.set_member_date(uuid, uuid, date);
drop function if exists public.past_celebration(date, boolean, date, date);
drop function if exists public.next_celebration(date, boolean, date, date);
drop function if exists public.celebration_day(date, date);
alter table public.list_members drop column if exists celebrate_on;

commit;
