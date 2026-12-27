-- 036_giver_reveals.sql
-- Givers decide whether a list's owner learns what they gave, and the owner
-- can no longer see gifts early by changing a date.
--
-- Who gave what (027, 035) used to show the owner every claim the day after.
-- Two problems: givers had no say, and it trusted whatever date was set at
-- that moment, so moving a date to yesterday opened everything at once.
--
-- - claims.shared_with_owner: the giver's answer for that gift: true (tell
--   them), false (keep it secret) or null (not answered, so secret). They
--   answer with set_gift_shared(), once the day is over. Like the rest of a
--   claim, the owner can never read it (008's rules); other givers can.
-- - profiles.share_gifts_given: "always tell people what I gave", which
--   stands in for a missing answer. Off by default; an answer beats it.
-- - lists.occasion_set_at / list_members.celebrate_set_at: when the date was
--   last changed, stamped by the database whatever the app sends. A day only
--   opens anything if it was set before that day came. Null is a date from
--   before this migration, which counts.
-- - "occasion_changed" pushes tell people when the list's date, or their own
--   day, is set, moved or removed.
-- - process_share_asks(): run daily by pg_cron. The day after someone's day it
--   asks them, once per occasion, whether to say what they gave ("share_ask").
--
-- get_gift_givers(), set_gift_thanked() and send_thank_you() keep their
-- signatures, so installed app versions keep working; they show fewer gifts.
-- The owner is never told that something is being kept from them.
--
-- "Today" is always UTC here. current_date follows the caller's time zone,
-- which a request can choose, and so could be most of a day early.
-- Undo: supabase/rollbacks/036_rollback.sql

begin;

alter table public.claims add column if not exists shared_with_owner boolean;
-- The occasion the giver was last asked about.
alter table public.claims add column if not exists share_asked_for date;
alter table public.profiles add column if not exists share_gifts_given boolean not null default false;
alter table public.lists add column if not exists occasion_set_at timestamptz;
alter table public.list_members add column if not exists celebrate_set_at timestamptz;

create or replace function public.utc_today()
returns date
language sql
stable
set search_path = ''
as $$
  select (now() at time zone 'utc')::date
$$;

-- When dates change -------------------------------------------------------------

create or replace function public.stamp_occasion_set_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    new.occasion_set_at := case when new.occasion_date is not null then now() end;
  elsif (new.occasion_date, new.occasion_repeats) is distinct from (old.occasion_date, old.occasion_repeats) then
    new.occasion_set_at := now();
  else
    new.occasion_set_at := old.occasion_set_at;
  end if;
  return new;
end;
$$;
revoke all on function public.stamp_occasion_set_at() from public, anon, authenticated;

drop trigger if exists stamp_occasion_set_at on public.lists;
create trigger stamp_occasion_set_at
  before insert or update on public.lists
  for each row execute function public.stamp_occasion_set_at();

-- Clearing someone's own day counts too: it moves them back to the list's
-- day, which may already be over.
create or replace function public.stamp_celebrate_set_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    new.celebrate_set_at := case when new.celebrate_on is not null then now() end;
  elsif new.celebrate_on is distinct from old.celebrate_on then
    new.celebrate_set_at := now();
  else
    new.celebrate_set_at := old.celebrate_set_at;
  end if;
  return new;
end;
$$;
revoke all on function public.stamp_celebrate_set_at() from public, anon, authenticated;

drop trigger if exists stamp_celebrate_set_at on public.list_members;
create trigger stamp_celebrate_set_at
  before insert or update on public.list_members
  for each row execute function public.stamp_celebrate_set_at();

-- "December 25", with the year for a day that isn't yearly.
create or replace function public.push_day(p_day date, p_repeats boolean)
returns text
language sql
immutable
set search_path = ''
as $$
  select to_char(p_day, case when p_repeats then 'FMMonth FMDD' else 'FMMonth FMDD, YYYY' end)
$$;
revoke all on function public.push_day(date, boolean) from public, anon, authenticated;

create or replace function public.push_first_name(p_user uuid)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(
    (select nullif(trim(p.given_name), '') from public.profiles p where p.id = p_user),
    public.push_display_name(p_user))
$$;
revoke all on function public.push_first_name(uuid) from public, anon, authenticated;

create or replace function public.push_on_occasion_change()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  -- The day it means now, so that fixing a birth year says nothing.
  v_old date := coalesce(public.next_occasion_date(old.occasion_date, old.occasion_repeats, public.utc_today()), old.occasion_date);
  v_new date := coalesce(public.next_occasion_date(new.occasion_date, new.occasion_repeats, public.utc_today()), new.occasion_date);
  v_to uuid[];
  v_who text;
  v_title text := coalesce(nullif(trim(new.title), ''), 'a list');
begin
  if v_old is not distinct from v_new or coalesce(new.is_archived, false) then
    return new;
  end if;
  select array_agg(m.user_id) into v_to
  from public.list_members m
  where m.list_id = new.id and m.role = 'member' and m.user_id <> new.owner_id;
  if v_to is null then
    return new;
  end if;
  v_who := public.push_first_name(new.owner_id);
  perform public.send_push(
    v_to,
    'occasion_changed',
    public.push_clip(v_who || case
      when v_new is null then ' removed the date of '
      when v_old is null then ' set a date for '
      else ' changed the date of ' end || v_title),
    case
      when v_new is null then 'It was ' || public.push_day(v_old, old.occasion_repeats) || '.'
      when v_old is null then 'It’s ' || public.push_day(v_new, new.occasion_repeats) || '.'
      else 'It’s now ' || public.push_day(v_new, new.occasion_repeats)
        || '. It was ' || public.push_day(v_old, old.occasion_repeats) || '.'
    end,
    jsonb_build_object('eventType', 'occasion_changed', 'listId', new.id, 'ownerId', new.owner_id)
  );
  return new;
exception when others then
  raise warning 'push_on_occasion_change: %', sqlerrm;
  return new;
end;
$$;
revoke all on function public.push_on_occasion_change() from public, anon, authenticated;

drop trigger if exists push_on_occasion_change on public.lists;
create trigger push_on_occasion_change
  after update of occasion_date, occasion_repeats on public.lists
  for each row execute function public.push_on_occasion_change();

create or replace function public.push_on_member_date_change()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  l public.lists;
  v_day date;
begin
  if new.celebrate_on is not distinct from old.celebrate_on then
    return new;
  end if;
  select * into l from public.lists where id = new.list_id;
  if l.occasion_date is null or new.user_id = l.owner_id or coalesce(l.is_archived, false) then
    return new;
  end if;
  v_day := coalesce(new.celebrate_on,
                    public.next_occasion_date(l.occasion_date, l.occasion_repeats, public.utc_today()),
                    l.occasion_date);
  perform public.send_push(
    array[new.user_id],
    'occasion_changed',
    public.push_clip(public.push_first_name(l.owner_id) || ' changed your day for '
      || coalesce(nullif(trim(l.title), ''), 'a list')),
    'You’re now celebrating together on ' || public.push_day(v_day, true) || '.',
    jsonb_build_object('eventType', 'occasion_changed', 'listId', l.id, 'ownerId', l.owner_id)
  );
  return new;
exception when others then
  raise warning 'push_on_member_date_change: %', sqlerrm;
  return new;
end;
$$;
revoke all on function public.push_on_member_date_change() from public, anon, authenticated;

drop trigger if exists push_on_member_date_change on public.list_members;
create trigger push_on_member_date_change
  after update of celebrate_on on public.list_members
  for each row execute function public.push_on_member_date_change();

-- Whose gifts are whose -----------------------------------------------------------

-- Each gift on a list whose giver's day is over, and whether they share it:
-- their answer, else "always", else null. Every function below goes through
-- this, so there is one place that decides. Not callable by the app.
create or replace function public.past_gifts(p_list_id uuid, p_today date default public.utc_today())
returns table (item_id uuid, item_name text, image_uri text, giver_id uuid, occasion_on date, day date, shared boolean)
language sql
stable
security definer
set search_path = ''
as $$
  select i.id, i.name, i.image_uri, c.claimed_by, d.o_on, d.o_day,
         coalesce(c.shared_with_owner, case when p.share_gifts_given then true end)
  from public.claims c
  join public.items i on i.id = c.item_id
  join public.lists l on l.id = i.list_id
  left join public.list_members m on m.list_id = l.id and m.user_id = c.claimed_by
  cross join lateral public.past_celebration(l.occasion_date, l.occasion_repeats, m.celebrate_on, p_today) d
  left join public.profiles p on p.id = c.claimed_by
  where l.id = p_list_id
    -- An item moved to a list whose day is over takes no claims with it.
    and (c.list_id is null or c.list_id = i.list_id)
    and c.claimed_at < (d.o_day + 1)::timestamp at time zone 'utc'
    -- Both dates were in place before the day came.
    and coalesce((l.occasion_set_at at time zone 'utc')::date < d.o_day, true)
    and coalesce((m.celebrate_set_at at time zone 'utc')::date < d.o_day, true)
$$;
revoke all on function public.past_gifts(uuid, date) from public, anon, authenticated;

-- As 035, in UTC.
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
  cross join lateral public.past_celebration(l.occasion_date, l.occasion_repeats, d.celebrate_on, public.utc_today()) c
  where l.id = p_list_id and l.owner_id = auth.uid()
$$;
revoke all on function public.revealed_occasion(uuid) from public, anon, authenticated;

-- Who gave what, for the owner: only what each giver chose to share.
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
    select g.item_id, g.item_name, g.image_uri,
           g.giver_id,
           coalesce(nullif(trim(p.given_name), ''), p.display_name),
           v_on, t.thanked_at, t.message
    from public.past_gifts(p_list_id) g
    left join public.profiles p on p.id = g.giver_id
    left join public.gift_thanks t
      on t.list_id = p_list_id and t.item_id = g.item_id and t.occasion_on = v_on
    where g.occasion_on = v_on and g.shared
    order by g.item_name;
end;
$$;
revoke all on function public.get_gift_givers(uuid) from public, anon;
grant execute on function public.get_gift_givers(uuid) to authenticated;

-- The giver's side --------------------------------------------------------------

-- The caller's own gifts on a list, once their day is over; for a yearly
-- occasion, for 60 days (as the owner's page, THANKS_WINDOW_DAYS in the app).
create or replace function public.get_my_past_gifts(p_list_id uuid)
returns table (item_id uuid, item_name text, occasion_on date, shared boolean)
language sql
stable
security definer
set search_path = ''
as $$
  select g.item_id, g.item_name, g.occasion_on, g.shared
  from public.past_gifts(p_list_id) g
  join public.lists l on l.id = p_list_id
  where g.giver_id = auth.uid()
    and l.owner_id <> auth.uid()
    and (not coalesce(l.occasion_repeats, false) or public.utc_today() - g.day <= 60)
  order by g.item_name
$$;
revoke all on function public.get_my_past_gifts(uuid) from public, anon;
grant execute on function public.get_my_past_gifts(uuid) to authenticated;

-- The caller's answer for one of those gifts. It can be changed.
create or replace function public.set_gift_shared(p_item_id uuid, p_shared boolean)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if p_shared is null then
    raise exception 'Choose whether to tell them' using errcode = '22023';
  end if;
  update public.claims c
  set shared_with_owner = p_shared
  where c.item_id = p_item_id
    and c.claimed_by = auth.uid()
    and exists (
      select 1 from public.items i
      cross join lateral public.get_my_past_gifts(i.list_id) g
      where i.id = p_item_id and g.item_id = p_item_id
    );
  if not found then
    raise exception 'You can choose this after the day' using errcode = '42501';
  end if;
end;
$$;
revoke all on function public.set_gift_shared(uuid, boolean) from public, anon;
grant execute on function public.set_gift_shared(uuid, boolean) to authenticated;

-- Asks givers who haven't answered, once per occasion and list. A week's
-- grace covers days the job didn't run.
create or replace function public.process_share_asks(p_today date default public.utc_today())
returns int
language plpgsql
security definer
set search_path = ''
as $$
declare
  r record;
  v_sent int := 0;
begin
  for r in
    select l.id, l.owner_id, g.giver_id, g.occasion_on, array_agg(g.item_id) as items
    from public.lists l
    cross join lateral public.past_gifts(l.id, p_today) g
    join public.claims c on c.item_id = g.item_id
    where l.occasion_date is not null
      and not coalesce(l.is_archived, false)
      and g.giver_id <> l.owner_id
      and g.shared is null
      and g.day between p_today - 7 and p_today - 1
      and c.share_asked_for is distinct from g.occasion_on
    group by l.id, l.owner_id, g.giver_id, g.occasion_on
  loop
    update public.claims set share_asked_for = r.occasion_on where item_id = any (r.items);
    v_sent := v_sent + 1;
    begin
      perform public.send_push(
        array[r.giver_id],
        'share_ask',
        public.push_clip('Tell ' || public.push_first_name(r.owner_id) || ' what you gave?'),
        'It stays secret unless you say so. Tap to choose.',
        jsonb_build_object('eventType', 'share_ask', 'listId', r.id, 'ownerId', r.owner_id)
      );
    exception when others then
      raise warning 'process_share_asks: push failed: %', sqlerrm;
    end;
  end loop;
  return v_sent;
end;
$$;
revoke all on function public.process_share_asks(date) from public, anon, authenticated;

-- Daily, where pg_cron is on. Scheduling by name replaces an earlier schedule.
do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.schedule(
      'share-asks',
      '17 16 * * *',
      'select public.process_share_asks()'
    );
  end if;
end;
$$;

commit;
