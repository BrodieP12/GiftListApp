-- Group gift database tests (migration 028). Run with run.sh.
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
-- Pushes sent since the last call, as "to|title|body", and forgets them.
create function pg_temp.pushes() returns text[] language plpgsql as $$
declare v text[];
begin
  select array_agg((m ->> 'to') || '|' || (m ->> 'title') || '|' || (m ->> 'body') order by m ->> 'to')
  into v from net.calls c, jsonb_array_elements(c.body) m;
  delete from net.calls;
  return coalesce(v, '{}');
end $$;
set client_min_messages = notice;

-- Sam's 30th: Mum, Jo and Kim are giving; Lee isn't on the list.
insert into auth.users values
 ('a0000000-0000-0000-0000-000000000001'), ('b0000000-0000-0000-0000-000000000002'),
 ('c0000000-0000-0000-0000-000000000003'), ('d0000000-0000-0000-0000-000000000004'),
 ('e0000000-0000-0000-0000-000000000005');
insert into public.profiles (id, display_name, given_name) values
 ('a0000000-0000-0000-0000-000000000001', 'sam', 'Sam'),
 ('b0000000-0000-0000-0000-000000000002', 'mum', 'Mum'),
 ('c0000000-0000-0000-0000-000000000003', 'jo', 'Jo'),
 ('d0000000-0000-0000-0000-000000000004', 'kim', 'Kim'),
 ('e0000000-0000-0000-0000-000000000005', 'lee', 'Lee');
insert into public.lists (id, owner_id, title) values
 ('11111111-0000-0000-0000-000000000001', 'a0000000-0000-0000-0000-000000000001', 'Sam’s 30th');
insert into public.list_members (list_id, user_id, role) values
 ('11111111-0000-0000-0000-000000000001', 'a0000000-0000-0000-0000-000000000001', 'owner'),
 ('11111111-0000-0000-0000-000000000001', 'b0000000-0000-0000-0000-000000000002', 'member'),
 ('11111111-0000-0000-0000-000000000001', 'c0000000-0000-0000-0000-000000000003', 'member'),
 ('11111111-0000-0000-0000-000000000001', 'd0000000-0000-0000-0000-000000000004', 'member');
insert into public.items (id, list_id, owner_id, name) values
 ('22222222-0000-0000-0000-000000000001', '11111111-0000-0000-0000-000000000001', 'a0000000-0000-0000-0000-000000000001', 'Espresso machine'),
 ('22222222-0000-0000-0000-000000000002', '11111111-0000-0000-0000-000000000001', 'a0000000-0000-0000-0000-000000000001', 'Bike'),
 ('22222222-0000-0000-0000-000000000003', '11111111-0000-0000-0000-000000000001', 'a0000000-0000-0000-0000-000000000001', 'Lamp'),
 ('22222222-0000-0000-0000-000000000004', '11111111-0000-0000-0000-000000000001', 'a0000000-0000-0000-0000-000000000001', 'Rug'),
 ('22222222-0000-0000-0000-000000000005', '11111111-0000-0000-0000-000000000001', 'a0000000-0000-0000-0000-000000000001', 'Book');
insert into public.claims (item_id, list_id, claimed_by, list_owner_id) values
 ('22222222-0000-0000-0000-000000000005', '11111111-0000-0000-0000-000000000001', 'd0000000-0000-0000-0000-000000000004', 'a0000000-0000-0000-0000-000000000001');
insert into public.push_tokens (token, user_id, platform) values
 ('T[sam]', 'a0000000-0000-0000-0000-000000000001', 'android'),
 ('T[mum]', 'b0000000-0000-0000-0000-000000000002', 'android'),
 ('T[jo]', 'c0000000-0000-0000-0000-000000000003', 'android'),
 ('T[kim]', 'd0000000-0000-0000-0000-000000000004', 'android');
delete from net.calls;

set role authenticated;

-- Starting ---------------------------------------------------------------------------
select pg_temp.as_user('a0000000-0000-0000-0000-000000000001');
select pg_temp.fails($$select public.start_group_gift('22222222-0000-0000-0000-000000000001', 349, null)$$,
  'Only people giving', 'the list’s owner can’t start one');
select pg_temp.check((select count(*) = 0 from public.group_gifts_for_list('11111111-0000-0000-0000-000000000001')),
  'the owner sees no group gifts');
select pg_temp.fails($$select count(*) from public.group_gifts$$, 'permission denied', 'nobody reads group gifts directly');
select pg_temp.as_user('e0000000-0000-0000-0000-000000000005');
select pg_temp.fails($$select public.start_group_gift('22222222-0000-0000-0000-000000000001', 349, null)$$,
  'Only people giving', 'someone not on the list can’t start one');

select pg_temp.as_user('b0000000-0000-0000-0000-000000000002');
select set_config('test.gift', public.start_group_gift('22222222-0000-0000-0000-000000000001', 349, 100)::text, false);
reset role;
select pg_temp.check(
  (select claimed_by = 'b0000000-0000-0000-0000-000000000002' and not auto_release from public.claims where item_id = '22222222-0000-0000-0000-000000000001'),
  'starting one reserves the item for the group, never released for being slow');
select pg_temp.check(
  (select c.kind = 'gift' and c.title = 'Espresso machine · group gift'
     and (select array_agg(user_id) from public.conversation_participants p where p.conversation_id = c.id) = array['b0000000-0000-0000-0000-000000000002'::uuid]
   from public.group_gifts g join public.conversations c on c.id = g.conversation_id
   where g.id = current_setting('test.gift')::uuid),
  'it has its own chat, with the organiser in it');
select pg_temp.check(
  pg_temp.pushes() = array['T[jo]|Group gift: Espresso machine|Mum started one on Sam’s 30th. Chip in?',
                           'T[kim]|Group gift: Espresso machine|Mum started one on Sam’s 30th. Chip in?'],
  'the other givers are told, never the owner');
set role authenticated;

select pg_temp.as_user('c0000000-0000-0000-0000-000000000003');
select pg_temp.fails($$select public.start_group_gift('22222222-0000-0000-0000-000000000001', 300, null)$$,
  'already a group gift', 'only one group gift per item');
select pg_temp.fails($$select public.start_group_gift('22222222-0000-0000-0000-000000000005', 30, null)$$,
  'already reserved', 'not on something someone else reserved');
select pg_temp.fails($$select public.start_group_gift('22222222-0000-0000-0000-000000000002', 0, null)$$,
  'Set how much', 'it needs a price');

-- Chipping in ------------------------------------------------------------------------
select public.pledge_group_gift(current_setting('test.gift')::uuid, 80);
select pg_temp.check(
  (select pledged = 180 and pledge_count = 2 and my_amount = 80 and conversation_id is not null
   from public.group_gifts_for_list('11111111-0000-0000-0000-000000000001')),
  'chipping in counts towards the total and joins the chat');
select pg_temp.check(public.can_message((select conversation_id from public.group_gifts_for_list('11111111-0000-0000-0000-000000000001'))),
  'people who chipped in can write in its chat');
select pg_temp.check(
  (select array_agg(name || ':' || amount order by name) from public.group_gift_pledges_for(current_setting('test.gift')::uuid))
    = array['Jo:80.00', 'Mum:100.00'],
  'people who chipped in see who pledged what');

select pg_temp.as_user('d0000000-0000-0000-0000-000000000004');
select pg_temp.check(
  (select pledged = 180 and my_amount is null and conversation_id is null
   from public.group_gifts_for_list('11111111-0000-0000-0000-000000000001')),
  'other givers see the total, but not the chat');
select pg_temp.check((select count(*) = 0 from public.group_gift_pledges_for(current_setting('test.gift')::uuid)),
  '…and not who pledged what');

select pg_temp.as_user('c0000000-0000-0000-0000-000000000003');
select public.pledge_group_gift(current_setting('test.gift')::uuid, 0);
select pg_temp.check((select pledged = 100 from public.group_gifts_for_list('11111111-0000-0000-0000-000000000001')),
  'a pledge can be taken back');
select public.pledge_group_gift(current_setting('test.gift')::uuid, 80);

reset role;
delete from net.calls;
insert into public.messages (conversation_id, sender_id, content)
select conversation_id, 'c0000000-0000-0000-0000-000000000003', 'I can do 80'
from public.group_gifts where id = current_setting('test.gift')::uuid;
select pg_temp.check(pg_temp.pushes() = array['T[mum]|Espresso machine · group gift|jo: I can do 80'],
  'its chat’s notifications are titled with the gift');
set role authenticated;

-- Buying -----------------------------------------------------------------------------
select pg_temp.fails($$select public.mark_group_gift_bought(current_setting('test.gift')::uuid)$$,
  'Only the organiser', 'only the organiser marks it bought');
select pg_temp.as_user('b0000000-0000-0000-0000-000000000002');
select public.set_group_gift_target(current_setting('test.gift')::uuid, 330);
select public.mark_group_gift_bought(current_setting('test.gift')::uuid);
reset role;
select pg_temp.check(
  (select stage = 'bought' from public.claims where item_id = '22222222-0000-0000-0000-000000000001'),
  'marking it bought moves the reservation to Bought');
select pg_temp.check(pg_temp.pushes() = array['T[jo]|Mum bought the Espresso machine|You pledged $80, so settle up with Mum.'],
  'people who chipped in are told what they owe');
set role authenticated;
select pg_temp.check(
  (select status = 'bought' and target = 330 from public.group_gifts_for_list('11111111-0000-0000-0000-000000000001')),
  'it shows as bought, at the new price');
select public.set_pledge_paid(current_setting('test.gift')::uuid, 'c0000000-0000-0000-0000-000000000003', true);
select pg_temp.check(
  (select bool_and(paid_at is not null) from public.group_gift_pledges_for(current_setting('test.gift')::uuid)),
  'the organiser ticks people off as they pay (and has paid their own share)');
select pg_temp.as_user('c0000000-0000-0000-0000-000000000003');
select pg_temp.fails($$select public.pledge_group_gift(current_setting('test.gift')::uuid, 90)$$,
  'closed', 'pledges can’t change once it’s bought');

-- Calling it off ---------------------------------------------------------------------
select pg_temp.as_user('b0000000-0000-0000-0000-000000000002');
select set_config('test.bike', public.start_group_gift('22222222-0000-0000-0000-000000000002', 400, null)::text, false);
select pg_temp.as_user('d0000000-0000-0000-0000-000000000004');
select public.pledge_group_gift(current_setting('test.bike')::uuid, 20);
reset role;
delete from net.calls;
set role authenticated;
select pg_temp.as_user('b0000000-0000-0000-0000-000000000002');
select public.cancel_group_gift(current_setting('test.bike')::uuid);
reset role;
select pg_temp.check(
  not exists (select 1 from public.claims where item_id = '22222222-0000-0000-0000-000000000002'),
  'calling it off frees the item');
select pg_temp.check(pg_temp.pushes() = array['T[kim]|Group gift called off|Mum called off the group gift for the Bike. Nothing to pay.'],
  'people who chipped in are told it’s off');

-- Leaving ----------------------------------------------------------------------------
set role authenticated;
select pg_temp.as_user('c0000000-0000-0000-0000-000000000003');
select set_config('test.lamp', public.start_group_gift('22222222-0000-0000-0000-000000000003', 60, 30)::text, false);
select pg_temp.as_user('d0000000-0000-0000-0000-000000000004');
select set_config('test.rug', public.start_group_gift('22222222-0000-0000-0000-000000000004', 200, null)::text, false);
select public.pledge_group_gift(current_setting('test.lamp')::uuid, 10);
reset role;
delete from public.list_members where list_id = '11111111-0000-0000-0000-000000000001' and user_id = 'c0000000-0000-0000-0000-000000000003';
select pg_temp.check((select status = 'cancelled' from public.group_gifts where id = current_setting('test.lamp')::uuid),
  'someone leaving the list calls off their group gifts');
select pg_temp.check(
  not exists (select 1 from public.conversation_participants cp join public.group_gifts g on g.conversation_id = cp.conversation_id
              where cp.user_id = 'c0000000-0000-0000-0000-000000000003'),
  '…and leaves their group gift chats');
delete from public.claims where item_id = '22222222-0000-0000-0000-000000000004';
select pg_temp.check((select status = 'cancelled' from public.group_gifts where id = current_setting('test.rug')::uuid),
  'releasing the group’s reservation calls it off');
