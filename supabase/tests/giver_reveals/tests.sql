-- Tests for givers' choices and dates that count (migration 036). Run with run.sh.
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
create function pg_temp.sam() returns void language sql as $$ select pg_temp.as_user('a0000000-0000-0000-0000-000000000001') $$;
create function pg_temp.jo() returns void language sql as $$ select pg_temp.as_user('b0000000-0000-0000-0000-000000000002') $$;
create function pg_temp.kim() returns void language sql as $$ select pg_temp.as_user('c0000000-0000-0000-0000-000000000003') $$;
create function pg_temp.bodies(token text) returns text language sql as $$
  select string_agg(m ->> 'body', ' | ') from net.calls c, jsonb_array_elements(c.body) m where m ->> 'to' = token
$$;

-- Sam's Christmas was two days ago, on a date set long before. Jo gave the
-- bike and the mug, Kim the book. Sam's birthday is in 60 days; Jo is getting
-- the lamp and Kim the vase, both three days ago.
insert into auth.users values
 ('a0000000-0000-0000-0000-000000000001'), ('b0000000-0000-0000-0000-000000000002'), ('c0000000-0000-0000-0000-000000000003');
insert into public.profiles (id, display_name, given_name) values
 ('a0000000-0000-0000-0000-000000000001', 'sam', 'Sam'),
 ('b0000000-0000-0000-0000-000000000002', 'jo', 'Jo'),
 ('c0000000-0000-0000-0000-000000000003', 'kim', 'Kim');
insert into public.lists (id, owner_id, title, occasion_kind, occasion_date) values
 ('11111111-0000-0000-0000-000000000001', 'a0000000-0000-0000-0000-000000000001', 'Christmas', 'christmas', public.utc_today() - 2),
 ('11111111-0000-0000-0000-000000000002', 'a0000000-0000-0000-0000-000000000001', 'Birthday', 'birthday', public.utc_today() + 60);
insert into public.list_members (list_id, user_id, role)
select l.id, u.id, case when u.id = l.owner_id then 'owner' else 'member' end from public.lists l, auth.users u;
insert into public.items (id, list_id, owner_id, name)
select v.id::uuid, v.list::uuid, 'a0000000-0000-0000-0000-000000000001', v.name from (values
 ('22222222-0000-0000-0000-000000000001', '11111111-0000-0000-0000-000000000001', 'Bike'),
 ('22222222-0000-0000-0000-000000000002', '11111111-0000-0000-0000-000000000001', 'Book'),
 ('22222222-0000-0000-0000-000000000003', '11111111-0000-0000-0000-000000000001', 'Mug'),
 ('22222222-0000-0000-0000-000000000004', '11111111-0000-0000-0000-000000000002', 'Lamp'),
 ('22222222-0000-0000-0000-000000000005', '11111111-0000-0000-0000-000000000002', 'Vase')) v (id, list, name);
insert into public.claims (item_id, list_id, claimed_by, list_owner_id, claimed_at)
select i.id, i.list_id,
       case when i.name in ('Book', 'Vase') then 'c0000000-0000-0000-0000-000000000003'::uuid else 'b0000000-0000-0000-0000-000000000002' end,
       i.owner_id, now() - interval '3 days'
from public.items i;
insert into public.push_tokens (token, user_id, platform) values
 ('ExponentPushToken[sam]', 'a0000000-0000-0000-0000-000000000001', 'android'),
 ('ExponentPushToken[jo]', 'b0000000-0000-0000-0000-000000000002', 'android'),
 ('ExponentPushToken[kim]', 'c0000000-0000-0000-0000-000000000003', 'android');
delete from net.calls;
-- As on the live database, where row-level security narrows it to the owner's.
grant update on public.lists to authenticated;

-- When the date was set, as if set `p_days` ago: only a superuser with the stamp off can.
create function pg_temp.set_ago(p_list uuid, p_days int) returns void language plpgsql as $$
begin
  alter table public.lists disable trigger stamp_occasion_set_at;
  update public.lists set occasion_set_at = now() - make_interval(days => p_days) where id = p_list;
  alter table public.lists enable trigger stamp_occasion_set_at;
end $$;

-- A date added after the day -----------------------------------------------------------
set role authenticated;
select pg_temp.jo();
select pg_temp.check((select count(*) = 0 from public.get_my_past_gifts('11111111-0000-0000-0000-000000000001')), 'a date set after the day asks givers nothing');
reset role;
select pg_temp.check(public.process_share_asks() = 0, '…and sends no asks');
update public.profiles set share_gifts_given = true;
set role authenticated;
select pg_temp.sam();
select pg_temp.check(pg_temp.given('11111111-0000-0000-0000-000000000001') = '', '…and shows nothing, even from people who always share');
reset role;
update public.profiles set share_gifts_given = false;
select pg_temp.set_ago('11111111-0000-0000-0000-000000000001', 30);

-- The giver's choice --------------------------------------------------------------------
set role authenticated;
select pg_temp.sam();
select pg_temp.check(pg_temp.given('11111111-0000-0000-0000-000000000001') = '', 'gifts stay secret until the giver says so');
select pg_temp.fails($$select public.set_gift_shared('22222222-0000-0000-0000-000000000001', true)$$,
  'after the day', 'the owner can’t answer for a giver');
select pg_temp.check((select count(*) = 0 from public.get_my_past_gifts('11111111-0000-0000-0000-000000000001')), '…or learn there is anything to answer');
select pg_temp.fails($$select * from public.past_gifts('11111111-0000-0000-0000-000000000001')$$, 'permission denied', '…or read the list behind it');
select pg_temp.fails($$select public.process_share_asks()$$, 'permission denied', 'the app can’t run the daily job');
select pg_temp.kim();
select pg_temp.fails($$select public.set_gift_shared('22222222-0000-0000-0000-000000000001', true)$$,
  'after the day', 'nor can another giver');
select pg_temp.jo();
select pg_temp.check((select string_agg(item_name || ':' || coalesce(shared::text, '?'), ' ') from public.get_my_past_gifts('11111111-0000-0000-0000-000000000001')) = 'Bike:? Mug:?',
  'a giver sees their own gifts, unanswered');
select pg_temp.fails($$select public.set_gift_shared('22222222-0000-0000-0000-000000000004', true)$$,
  'after the day', 'nothing can be answered before the day');
select public.set_gift_shared('22222222-0000-0000-0000-000000000001', true);
select public.set_gift_shared('22222222-0000-0000-0000-000000000003', false);
select pg_temp.sam();
select pg_temp.check(pg_temp.given('11111111-0000-0000-0000-000000000001') = 'Bike:Jo', 'the owner sees only what was shared');
select pg_temp.fails($$select public.set_gift_thanked('11111111-0000-0000-0000-000000000001', '22222222-0000-0000-0000-000000000003', true)$$,
  'Nobody gave that gift', 'a secret gift can’t be found out by thanking');
select pg_temp.fails($$select public.send_thank_you('11111111-0000-0000-0000-000000000001', '22222222-0000-0000-0000-000000000002', 'Thanks!')$$,
  'Nobody gave that gift', '…nor an unanswered one');

-- Always share
reset role;
update public.profiles set share_gifts_given = true where given_name in ('Jo', 'Kim');
set role authenticated;
select pg_temp.check(pg_temp.given('11111111-0000-0000-0000-000000000001') = 'Bike:Jo Book:Kim', '“always” answers for them, but a “keep secret” stands');
select pg_temp.jo();
select public.set_gift_shared('22222222-0000-0000-0000-000000000001', false);
select pg_temp.sam();
select pg_temp.check(pg_temp.given('11111111-0000-0000-0000-000000000001') = 'Book:Kim', 'an answer can be taken back');

-- Moving dates ----------------------------------------------------------------------------
-- Both still always share, so only the date stands in the way.
select pg_temp.fails($$select * from public.get_gift_givers('11111111-0000-0000-0000-000000000002')$$, 'after the day', 'before the day nothing opens');
reset role; delete from net.calls;
begin;
set local role authenticated;
update public.lists set occasion_date = public.utc_today() - 1, occasion_set_at = now() - interval '1 year' where id = '11111111-0000-0000-0000-000000000002';
select pg_temp.check(pg_temp.given('11111111-0000-0000-0000-000000000002') = '', 'moving the list’s date to yesterday shows nothing, whatever the app says about when');
reset role;
select pg_temp.check(pg_temp.titles('ExponentPushToken[jo]') = 'Sam changed the date of Birthday' and pg_temp.titles('ExponentPushToken[sam]') is null
  and pg_temp.bodies('ExponentPushToken[kim]') like 'It’s now % It was %.', '…and tells the givers, not the owner');
rollback;
begin;
set local role authenticated;
update public.lists set occasion_date = public.utc_today() where id = '11111111-0000-0000-0000-000000000002';
reset role;
select pg_temp.check((select count(*) = 0 from public.past_gifts('11111111-0000-0000-0000-000000000002', public.utc_today() + 1)), 'nor does moving it to today, tomorrow');
rollback;
begin;
set local role authenticated;
update public.lists set occasion_date = '1990-01-01'::date + (public.utc_today() - 1 - date_trunc('year', public.utc_today())::date), occasion_repeats = true where id = '11111111-0000-0000-0000-000000000002';
select pg_temp.check(pg_temp.given('11111111-0000-0000-0000-000000000002') = '', 'nor does making it a yearly day that has just gone');
rollback;
begin;
set local role authenticated;
select public.set_member_date('11111111-0000-0000-0000-000000000002', 'b0000000-0000-0000-0000-000000000002', public.utc_today() - 1);
select pg_temp.check(pg_temp.given('11111111-0000-0000-0000-000000000002') = '', 'nor does moving one person’s day to yesterday');
reset role;
select pg_temp.check(pg_temp.titles('ExponentPushToken[jo]') = 'Sam changed your day for Birthday' and pg_temp.titles('ExponentPushToken[kim]') is null, '…which tells only them');
rollback;
begin;
-- Kim's own day for Christmas is in a week, set last month; then Sam clears it.
alter table public.list_members disable trigger stamp_celebrate_set_at;
update public.list_members set celebrate_on = public.utc_today() + 7, celebrate_set_at = now() - interval '30 days'
where list_id = '11111111-0000-0000-0000-000000000001' and user_id = 'c0000000-0000-0000-0000-000000000003';
alter table public.list_members enable trigger stamp_celebrate_set_at;
set local role authenticated;
select pg_temp.check(pg_temp.given('11111111-0000-0000-0000-000000000001') = '', 'someone still to come stays a surprise');
select public.set_member_date('11111111-0000-0000-0000-000000000001', 'c0000000-0000-0000-0000-000000000003', null);
select pg_temp.check(pg_temp.given('11111111-0000-0000-0000-000000000001') = '', '…also when their day is cleared to one that’s over');
rollback;
begin;
update public.items set list_id = '11111111-0000-0000-0000-000000000001' where name = 'Lamp';
set local role authenticated;
select pg_temp.check(pg_temp.given('11111111-0000-0000-0000-000000000001') = 'Book:Kim', 'nor does moving the item to a list whose day is over');
rollback;
begin;
set local timezone = 'Pacific/Kiritimati';
set local role authenticated;
select pg_temp.check(public.utc_today() = (now() at time zone 'utc')::date, 'asking from another time zone changes nothing');
rollback;
begin;
-- Set ahead of time, a day opens the day after as before.
update public.lists set occasion_date = public.utc_today() + 3 where id = '11111111-0000-0000-0000-000000000002';
select pg_temp.check((select count(*) = 0 from public.past_gifts('11111111-0000-0000-0000-000000000002', public.utc_today() + 3)), 'a date set ahead opens nothing on the day');
select pg_temp.check((select count(*) = 2 from public.past_gifts('11111111-0000-0000-0000-000000000002', public.utc_today() + 4)), '…and opens the day after');
rollback;

-- Changes that aren't news
delete from net.calls;
update public.lists set title = 'Xmas', occasion_date = occasion_date where id = '11111111-0000-0000-0000-000000000001';
select pg_temp.check((select occasion_set_at < now() - interval '29 days' from public.lists where id = '11111111-0000-0000-0000-000000000001'), 'saving other settings doesn’t restart the date');
begin;
update public.lists set occasion_date = '1990-03-02', occasion_repeats = true where id = '11111111-0000-0000-0000-000000000002';
delete from net.calls;
update public.lists set occasion_date = '1991-03-02' where id = '11111111-0000-0000-0000-000000000002';
select pg_temp.check((select count(*) = 0 from net.calls), 'fixing a birth year tells nobody');
update public.lists set occasion_date = null, occasion_kind = null where id = '11111111-0000-0000-0000-000000000002';
select pg_temp.check(pg_temp.titles('ExponentPushToken[jo]') = 'Sam removed the date of Birthday' and pg_temp.bodies('ExponentPushToken[jo]') = 'It was March 2.', 'removing a date tells people');
rollback;

-- Asking givers ----------------------------------------------------------------------------
update public.claims set shared_with_owner = null;
update public.profiles set share_gifts_given = given_name = 'Kim';
delete from net.calls;
select pg_temp.check(public.process_share_asks(public.utc_today() - 2) = 0, 'nobody is asked on the day');
select pg_temp.check(public.process_share_asks() = 1, 'afterwards each giver is asked once for all their gifts');
select pg_temp.check(pg_temp.titles('ExponentPushToken[jo]') = 'Tell Sam what you gave?'
  and pg_temp.titles('ExponentPushToken[kim]') is null and pg_temp.titles('ExponentPushToken[sam]') is null,
  '…but not someone who always shares, and never the owner');
select pg_temp.check(public.process_share_asks() = 0, '…and not again');
