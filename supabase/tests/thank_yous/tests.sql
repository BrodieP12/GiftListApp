-- Thank-you tracker database tests (migration 027). Run with run.sh.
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
set client_min_messages = notice;

-- Last dates -----------------------------------------------------------------------------
select pg_temp.check(public.last_occasion_date('2026-12-25', false, '2026-12-27') = '2026-12-25', 'a one-off day that has come');
select pg_temp.check(public.last_occasion_date('2026-12-25', false, '2026-12-17') is null, 'a one-off day still to come has no last time');
select pg_temp.check(public.last_occasion_date('1990-03-02', true, '2026-12-17') = '2026-03-02', 'a yearly day’s last time');
select pg_temp.check(public.last_occasion_date('2026-03-02', true, '2026-02-01') is null, 'a yearly day that hasn’t happened yet');

-- Sam's Christmas list: Jo gave the bike (a friend), Kim the book (not a
-- friend); Lee claimed the mug after the day, for next year.
insert into auth.users values
 ('a0000000-0000-0000-0000-000000000001'), ('b0000000-0000-0000-0000-000000000002'),
 ('c0000000-0000-0000-0000-000000000003'), ('d0000000-0000-0000-0000-000000000004');
insert into public.profiles (id, display_name, given_name) values
 ('a0000000-0000-0000-0000-000000000001', 'sam', 'Sam'),
 ('b0000000-0000-0000-0000-000000000002', 'jo', 'Jo'),
 ('c0000000-0000-0000-0000-000000000003', 'kim', 'Kim'),
 ('d0000000-0000-0000-0000-000000000004', 'lee', 'Lee');
insert into public.friends (requester_id, addressee_id, status) values
 ('a0000000-0000-0000-0000-000000000001', 'b0000000-0000-0000-0000-000000000002', 'accepted');
insert into public.lists (id, owner_id, title, occasion_kind, occasion_date, occasion_repeats) values
 ('11111111-0000-0000-0000-000000000001', 'a0000000-0000-0000-0000-000000000001', 'Christmas', 'christmas', current_date - 2, false),
 ('11111111-0000-0000-0000-000000000002', 'a0000000-0000-0000-0000-000000000001', 'Birthday', 'birthday', current_date + 20, false);
insert into public.list_members (list_id, user_id, role) values
 ('11111111-0000-0000-0000-000000000001', 'a0000000-0000-0000-0000-000000000001', 'owner'),
 ('11111111-0000-0000-0000-000000000001', 'b0000000-0000-0000-0000-000000000002', 'member'),
 ('11111111-0000-0000-0000-000000000001', 'c0000000-0000-0000-0000-000000000003', 'member'),
 ('11111111-0000-0000-0000-000000000001', 'd0000000-0000-0000-0000-000000000004', 'member');
insert into public.items (id, list_id, owner_id, name) values
 ('22222222-0000-0000-0000-000000000001', '11111111-0000-0000-0000-000000000001', 'a0000000-0000-0000-0000-000000000001', 'Bike'),
 ('22222222-0000-0000-0000-000000000002', '11111111-0000-0000-0000-000000000001', 'a0000000-0000-0000-0000-000000000001', 'Book'),
 ('22222222-0000-0000-0000-000000000003', '11111111-0000-0000-0000-000000000001', 'a0000000-0000-0000-0000-000000000001', 'Mug'),
 ('22222222-0000-0000-0000-000000000004', '11111111-0000-0000-0000-000000000002', 'a0000000-0000-0000-0000-000000000001', 'Lamp');
insert into public.claims (item_id, list_id, claimed_by, list_owner_id, claimed_at) values
 ('22222222-0000-0000-0000-000000000001', '11111111-0000-0000-0000-000000000001', 'b0000000-0000-0000-0000-000000000002', 'a0000000-0000-0000-0000-000000000001', now() - interval '10 days'),
 ('22222222-0000-0000-0000-000000000002', '11111111-0000-0000-0000-000000000001', 'c0000000-0000-0000-0000-000000000003', 'a0000000-0000-0000-0000-000000000001', now() - interval '5 days'),
 ('22222222-0000-0000-0000-000000000003', '11111111-0000-0000-0000-000000000001', 'd0000000-0000-0000-0000-000000000004', 'a0000000-0000-0000-0000-000000000001', now()),
 ('22222222-0000-0000-0000-000000000004', '11111111-0000-0000-0000-000000000002', 'b0000000-0000-0000-0000-000000000002', 'a0000000-0000-0000-0000-000000000001', now());
insert into public.push_tokens (token, user_id, platform) values
 ('ExponentPushToken[kim]', 'c0000000-0000-0000-0000-000000000003', 'android');
grant select on public.conversations, public.messages to authenticated;
delete from net.calls;

set role authenticated;
select pg_temp.as_user('a0000000-0000-0000-0000-000000000001');
select pg_temp.check(
  (select array_agg(item_name || ':' || giver_name order by item_name) from public.get_gift_givers('11111111-0000-0000-0000-000000000001'))
    = array['Bike:Jo', 'Book:Kim'],
  'after the day the owner sees who gave what, not what was claimed since');
select pg_temp.fails($$select * from public.get_gift_givers('11111111-0000-0000-0000-000000000002')$$,
  'after the day', 'before the day it stays a surprise');
select pg_temp.fails($$select public.set_gift_thanked('11111111-0000-0000-0000-000000000001', '22222222-0000-0000-0000-000000000003', true)$$,
  'Nobody gave that gift', 'a gift claimed after the day can’t be thanked yet');

select pg_temp.as_user('b0000000-0000-0000-0000-000000000002');
select pg_temp.fails($$select * from public.get_gift_givers('11111111-0000-0000-0000-000000000001')$$,
  'after the day', 'only the owner can see who gave what');

-- Ticking
select pg_temp.as_user('a0000000-0000-0000-0000-000000000001');
select public.set_gift_thanked('11111111-0000-0000-0000-000000000001', '22222222-0000-0000-0000-000000000002', true);
select pg_temp.check(
  (select thanked_at is not null from public.get_gift_givers('11111111-0000-0000-0000-000000000001') where item_name = 'Book'),
  'a gift can be ticked as thanked');
select public.set_gift_thanked('11111111-0000-0000-0000-000000000001', '22222222-0000-0000-0000-000000000002', false);
select pg_temp.check(
  (select thanked_at is null from public.get_gift_givers('11111111-0000-0000-0000-000000000001') where item_name = 'Book'),
  '…and unticked');

-- Sending
select pg_temp.check(
  public.send_thank_you('11111111-0000-0000-0000-000000000001', '22222222-0000-0000-0000-000000000001', 'Love the bike!') is not null,
  'thanking a friend goes into your chat');
reset role;
select pg_temp.check(
  (select count(*) = 1 from public.messages m
   join public.conversation_participants p on p.conversation_id = m.conversation_id and p.user_id = 'b0000000-0000-0000-0000-000000000002'
   where m.content = 'Love the bike!' and m.sender_id = 'a0000000-0000-0000-0000-000000000001'),
  'the message is from the owner, in their 1:1 chat');
set role authenticated;
select pg_temp.check(
  public.send_thank_you('11111111-0000-0000-0000-000000000001', '22222222-0000-0000-0000-000000000002', 'Thanks for the book') is null,
  'thanking someone who isn’t a friend sends a notification');
reset role;
select pg_temp.check(
  (select bool_and(m ->> 'title' = 'Sam says thank you' and m ->> 'body' = 'Thanks for the book' and m ->> 'to' = 'ExponentPushToken[kim]')
   from net.calls c, jsonb_array_elements(c.body) m),
  'the notification says who it’s from and what they wrote');
set role authenticated;
select pg_temp.check(
  (select count(*) = 2 from public.get_gift_givers('11111111-0000-0000-0000-000000000001') where thanked_at is not null),
  'sent thank-yous count as thanked');
select pg_temp.fails($$select public.send_thank_you('11111111-0000-0000-0000-000000000001', '22222222-0000-0000-0000-000000000002', '  ')$$,
  'Write a message', 'an empty thank-you is refused');

-- Gifts that weren't on the list
insert into public.gift_thanks (list_id, owner_id, occasion_on, description, giver_name)
values ('11111111-0000-0000-0000-000000000001', 'a0000000-0000-0000-0000-000000000001', current_date - 2, 'Wool socks', 'Gran');
select pg_temp.check((select count(*) = 3 from public.gift_thanks), 'the owner can add a gift that wasn’t on the list');
select pg_temp.fails(
  $$insert into public.gift_thanks (list_id, owner_id, occasion_on, item_id, giver_id)
    values ('11111111-0000-0000-0000-000000000001', 'a0000000-0000-0000-0000-000000000001', current_date - 2,
            '22222222-0000-0000-0000-000000000003', 'd0000000-0000-0000-0000-000000000004')$$,
  'row-level security', 'list gifts can only be recorded through the checks above');
select pg_temp.as_user('b0000000-0000-0000-0000-000000000002');
select pg_temp.check((select count(*) = 0 from public.gift_thanks), 'nobody else can read someone’s thank-yous');
select pg_temp.fails(
  $$insert into public.gift_thanks (list_id, owner_id, occasion_on, description, giver_name)
    values ('11111111-0000-0000-0000-000000000001', 'b0000000-0000-0000-0000-000000000002', current_date, 'x', 'y')$$,
  'row-level security', 'nobody can add gifts to someone else’s list');
reset role;
