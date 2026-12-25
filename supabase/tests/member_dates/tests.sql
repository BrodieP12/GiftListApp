-- Tests for different days with different people (migration 035). Run with run.sh.
\set ON_ERROR_STOP on
set client_min_messages = warning;

create function pg_temp.check(ok boolean, what text) returns void language plpgsql as $$
begin
  if not coalesce(ok, false) then raise exception 'FAILED: %', what; end if;
  raise notice 'ok: %', what;
end $$;
create function pg_temp.fails(sql text, expected text, what text) returns void language plpgsql as $$
begin
  begin
    execute sql;
  exception when others then
    if sqlerrm not like '%' || expected || '%' then
      raise exception 'FAILED: % (wrong error: %)', what, sqlerrm;
    end if;
    raise notice 'ok: %', what;
    return;
  end;
  raise exception 'FAILED: % (no error)', what;
end $$;
create function pg_temp.as_user(p uuid) returns void language sql as $$
  select set_config('test.uid', p::text, false)
$$;
-- "Bike:Jo Book:Kim", as the signed-in owner sees it.
create function pg_temp.given(p_list uuid) returns text language sql as $$
  select coalesce(string_agg(item_name || ':' || giver_name, ' ' order by item_name), '') from public.get_gift_givers(p_list)
$$;
create function pg_temp.titles(token text) returns text language sql as $$
  select string_agg(m ->> 'title', ' | ') from net.calls c, jsonb_array_elements(c.body) m where m ->> 'to' = token
$$;
set client_min_messages = notice;

-- Whose day is when ----------------------------------------------------------------------
select pg_temp.check(public.next_celebration('2025-12-25', true, '2027-01-10', '2026-12-17') = '2027-01-10', 'a later day replaces the list’s day');
select pg_temp.check(public.next_celebration('2025-12-25', true, '2027-01-10', '2026-12-28') = '2027-01-10', '…also once the list’s day has gone');
select pg_temp.check(public.next_celebration('2025-12-25', true, '2027-01-10', '2027-01-11') = '2027-12-25', '…and next year is the list’s day again');
select pg_temp.check(public.next_celebration('2025-12-25', true, '2026-12-20', '2026-12-21') = '2027-12-25', 'after an early day, the next is next year’s');
select pg_temp.check(public.next_celebration('2026-12-25', false, '2027-01-10', '2027-01-11') is null, 'a one-off has no next day once it’s over');
select pg_temp.check(public.next_celebration('2027-12-25', false, '2027-01-10', '2027-11-01') = '2027-12-25', 'a day left from another year is ignored');
select pg_temp.check((select o_on is null from public.past_celebration('2025-12-25', true, '2027-01-10', '2027-01-10')), 'their day isn’t over on the day');
select pg_temp.check((select o_on = '2026-12-25' and o_day = '2027-01-10' from public.past_celebration('2025-12-25', true, '2027-01-10', '2027-01-11')), '…but is the day after');
select pg_temp.check((select o_on = '2026-12-25' and o_day = '2026-12-20' from public.past_celebration('2025-12-25', true, '2026-12-20', '2026-12-21')), 'an early day is over before the list’s day');
select pg_temp.check((select o_on = '2027-12-25' and o_day = '2027-12-25' from public.past_celebration('2025-12-25', true, '2027-01-10', '2027-12-26')), 'last year’s day doesn’t open or hold back this year');

-- Sam's Christmas was two days ago. Jo has no day of their own, Kim's is in
-- two weeks, Lee's was three days ago.
insert into auth.users values
 ('a0000000-0000-0000-0000-000000000001'), ('b0000000-0000-0000-0000-000000000002'),
 ('c0000000-0000-0000-0000-000000000003'), ('d0000000-0000-0000-0000-000000000004');
insert into public.profiles (id, display_name, given_name) values
 ('a0000000-0000-0000-0000-000000000001', 'sam', 'Sam'),
 ('b0000000-0000-0000-0000-000000000002', 'jo', 'Jo'),
 ('c0000000-0000-0000-0000-000000000003', 'kim', 'Kim'),
 ('d0000000-0000-0000-0000-000000000004', 'lee', 'Lee');
insert into public.lists (id, owner_id, title, occasion_kind, occasion_date) values
 ('11111111-0000-0000-0000-000000000001', 'a0000000-0000-0000-0000-000000000001', 'Christmas', 'christmas', current_date - 2);
insert into public.list_members (list_id, user_id, role) values
 ('11111111-0000-0000-0000-000000000001', 'a0000000-0000-0000-0000-000000000001', 'owner'),
 ('11111111-0000-0000-0000-000000000001', 'b0000000-0000-0000-0000-000000000002', 'member'),
 ('11111111-0000-0000-0000-000000000001', 'c0000000-0000-0000-0000-000000000003', 'member'),
 ('11111111-0000-0000-0000-000000000001', 'd0000000-0000-0000-0000-000000000004', 'member');
insert into public.items (id, list_id, owner_id, name) values
 ('22222222-0000-0000-0000-000000000001', '11111111-0000-0000-0000-000000000001', 'a0000000-0000-0000-0000-000000000001', 'Bike'),
 ('22222222-0000-0000-0000-000000000002', '11111111-0000-0000-0000-000000000001', 'a0000000-0000-0000-0000-000000000001', 'Book'),
 ('22222222-0000-0000-0000-000000000003', '11111111-0000-0000-0000-000000000001', 'a0000000-0000-0000-0000-000000000001', 'Mug');
insert into public.claims (item_id, list_id, claimed_by, list_owner_id, claimed_at)
select i.id, i.list_id, v.who, i.owner_id, now() - interval '10 days'
from public.items i join (values
  ('Bike', 'b0000000-0000-0000-0000-000000000002'::uuid),
  ('Book', 'c0000000-0000-0000-0000-000000000003'),
  ('Mug', 'd0000000-0000-0000-0000-000000000004')) v (item, who) on v.item = i.name;

-- Setting a day -------------------------------------------------------------------------
set role authenticated;
select pg_temp.as_user('c0000000-0000-0000-0000-000000000003');
select pg_temp.fails(
  $$select public.set_member_date('11111111-0000-0000-0000-000000000001', 'c0000000-0000-0000-0000-000000000003', current_date)$$,
  'Could not change the date', 'only the owner can set someone’s day');
select pg_temp.as_user('a0000000-0000-0000-0000-000000000001');
select pg_temp.fails(
  $$select public.set_member_date('11111111-0000-0000-0000-000000000001', gen_random_uuid(), current_date)$$,
  'Could not change the date', 'only for people on the list');
select pg_temp.check(pg_temp.given('11111111-0000-0000-0000-000000000001') = 'Bike:Jo Book:Kim Mug:Lee', 'with no days set, everything opens together');
select public.set_member_date('11111111-0000-0000-0000-000000000001', 'c0000000-0000-0000-0000-000000000003', current_date + 14);
select public.set_member_date('11111111-0000-0000-0000-000000000001', 'd0000000-0000-0000-0000-000000000004', current_date - 3);

-- Who gave what -------------------------------------------------------------------------
select pg_temp.check(pg_temp.given('11111111-0000-0000-0000-000000000001') = 'Bike:Jo Mug:Lee', 'someone still to celebrate stays a surprise');
select pg_temp.fails(
  $$select public.send_thank_you('11111111-0000-0000-0000-000000000001', '22222222-0000-0000-0000-000000000002', 'Thanks!')$$,
  'Nobody gave that gift', '…and can’t be found out by thanking them');
select public.set_member_date('11111111-0000-0000-0000-000000000001', 'c0000000-0000-0000-0000-000000000003', current_date);
select pg_temp.check(pg_temp.given('11111111-0000-0000-0000-000000000001') = 'Bike:Jo Mug:Lee', 'nothing opens on their day itself');
select public.set_member_date('11111111-0000-0000-0000-000000000001', 'c0000000-0000-0000-0000-000000000003', current_date - 1);
select pg_temp.check(pg_temp.given('11111111-0000-0000-0000-000000000001') = 'Bike:Jo Book:Kim Mug:Lee', 'it opens the day after');
select public.set_gift_thanked('11111111-0000-0000-0000-000000000001', '22222222-0000-0000-0000-000000000002', true);
select pg_temp.check((select occasion_on = current_date - 2 and thanked_at is not null
  from public.get_gift_givers('11111111-0000-0000-0000-000000000001') where item_name = 'Book'), 'thank-yous are kept under the list’s occasion');

reset role;
update public.claims set claimed_at = now() where claimed_by = 'b0000000-0000-0000-0000-000000000002';
update public.lists set occasion_date = current_date;
set role authenticated;
select pg_temp.check(pg_temp.given('11111111-0000-0000-0000-000000000001') = 'Book:Kim Mug:Lee', 'before the list’s day, only those who celebrated early');
select public.set_member_date('11111111-0000-0000-0000-000000000001', 'c0000000-0000-0000-0000-000000000003', null);
select public.set_member_date('11111111-0000-0000-0000-000000000001', 'd0000000-0000-0000-0000-000000000004', null);
select pg_temp.fails($$select * from public.get_gift_givers('11111111-0000-0000-0000-000000000001')$$,
  'after the day', 'on the list’s own day it’s still a surprise');
reset role;

-- Reminders -----------------------------------------------------------------------------
delete from public.claims;
insert into public.push_tokens (token, user_id, platform) values
 ('ExponentPushToken[jo]', 'b0000000-0000-0000-0000-000000000002', 'android'),
 ('ExponentPushToken[kim]', 'c0000000-0000-0000-0000-000000000003', 'android');
delete from public.list_members where user_id = 'd0000000-0000-0000-0000-000000000004';
update public.lists set occasion_date = '2025-12-25', occasion_repeats = true;
update public.list_members set celebrate_on = '2027-01-10' where user_id = 'c0000000-0000-0000-0000-000000000003';
delete from net.calls;
select pg_temp.check(public.process_occasion_reminders('2026-12-11') = 1, 'two weeks before the list’s day, only people celebrating then');
select pg_temp.check(pg_temp.titles('ExponentPushToken[jo]') = 'Christmas is in 2 weeks' and pg_temp.titles('ExponentPushToken[kim]') is null, '…hear about it');
delete from net.calls;
select pg_temp.check(public.process_occasion_reminders('2026-12-27') = 1 and pg_temp.titles('ExponentPushToken[kim]') = 'Christmas with Sam is in 2 weeks',
  'the others are reminded before their own day');
select pg_temp.check(public.process_occasion_reminders('2026-12-27') = 0, '…once');
select pg_temp.check(public.process_occasion_reminders('2027-12-11') = 2, 'next year everyone is back on the list’s day');
