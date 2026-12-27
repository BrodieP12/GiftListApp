-- Undoes 036_giver_reveals.sql: "Who gave what" shows the owner every gift the
-- day after again (the functions below are 035's), and givers' answers are lost.

begin;

do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.unschedule(jobid) from cron.job where jobname = 'share-asks';
  end if;
end;
$$;

drop function if exists public.process_share_asks(date);
drop function if exists public.set_gift_shared(uuid, boolean);
drop function if exists public.get_my_past_gifts(uuid);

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

drop function if exists public.past_gifts(uuid, date);

drop trigger if exists push_on_member_date_change on public.list_members;
drop function if exists public.push_on_member_date_change();
drop trigger if exists push_on_occasion_change on public.lists;
drop function if exists public.push_on_occasion_change();
drop trigger if exists stamp_celebrate_set_at on public.list_members;
drop function if exists public.stamp_celebrate_set_at();
drop trigger if exists stamp_occasion_set_at on public.lists;
drop function if exists public.stamp_occasion_set_at();
drop function if exists public.push_first_name(uuid);
drop function if exists public.push_day(date, boolean);
drop function if exists public.utc_today();

alter table public.list_members drop column if exists celebrate_set_at;
alter table public.lists drop column if exists occasion_set_at;
alter table public.profiles drop column if exists share_gifts_given;
alter table public.claims
  drop column if exists share_asked_for,
  drop column if exists shared_with_owner;

commit;
