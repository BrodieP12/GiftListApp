-- Order-tracking database tests (migration 030). Run with run.sh; each check
-- prints "ok: …".
\set ON_ERROR_STOP on
set client_min_messages = warning;

-- Alice owns a list; Bob reserved the bike and the lamp on it, Carol the
-- socks. Dana is under 13.
insert into auth.users values
 ('a0000000-0000-0000-0000-000000000001'), ('b0000000-0000-0000-0000-000000000002'),
 ('c0000000-0000-0000-0000-000000000003'), ('d0000000-0000-0000-0000-000000000004');
insert into public.profiles (id, display_name, given_name, is_minor) values
 ('a0000000-0000-0000-0000-000000000001', 'alice', 'Alice', false),
 ('b0000000-0000-0000-0000-000000000002', 'bob', null, false),
 ('c0000000-0000-0000-0000-000000000003', 'carol', null, false),
 ('d0000000-0000-0000-0000-000000000004', 'dana', null, true);
insert into public.lists (id, owner_id, title) values
 ('11111111-0000-0000-0000-000000000001', 'a0000000-0000-0000-0000-000000000001', 'Birthday');
insert into public.list_members (list_id, user_id, role) values
 ('11111111-0000-0000-0000-000000000001', 'a0000000-0000-0000-0000-000000000001', 'owner'),
 ('11111111-0000-0000-0000-000000000001', 'b0000000-0000-0000-0000-000000000002', 'member'),
 ('11111111-0000-0000-0000-000000000001', 'c0000000-0000-0000-0000-000000000003', 'member');
insert into public.items (id, list_id, owner_id, name, price) values
 ('22222222-0000-0000-0000-000000000001', '11111111-0000-0000-0000-000000000001', 'a0000000-0000-0000-0000-000000000001', 'Red road bike', 249.99),
 ('22222222-0000-0000-0000-000000000002', '11111111-0000-0000-0000-000000000001', 'a0000000-0000-0000-0000-000000000001', 'Wool socks', 12),
 ('22222222-0000-0000-0000-000000000003', '11111111-0000-0000-0000-000000000001', 'a0000000-0000-0000-0000-000000000001', 'Desk lamp', 40);
insert into public.claims (item_id, list_id, claimed_by, list_owner_id) values
 ('22222222-0000-0000-0000-000000000001', '11111111-0000-0000-0000-000000000001', 'b0000000-0000-0000-0000-000000000002', 'a0000000-0000-0000-0000-000000000001'),
 ('22222222-0000-0000-0000-000000000002', '11111111-0000-0000-0000-000000000001', 'c0000000-0000-0000-0000-000000000003', 'a0000000-0000-0000-0000-000000000001'),
 ('22222222-0000-0000-0000-000000000003', '11111111-0000-0000-0000-000000000001', 'b0000000-0000-0000-0000-000000000002', 'a0000000-0000-0000-0000-000000000001');
insert into public.push_tokens (token, user_id, platform) values
 ('ExponentPushToken[alice]', 'a0000000-0000-0000-0000-000000000001', 'android'),
 ('ExponentPushToken[bob]', 'b0000000-0000-0000-0000-000000000002', 'android');
delete from net.calls;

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
create function pg_temp.pushes(p_event text, p_token text) returns bigint language sql as $$
  select count(*) from net.calls c, jsonb_array_elements(c.body) m
  where m -> 'data' ->> 'eventType' = p_event and m ->> 'to' = p_token
$$;
create function pg_temp.as_user(p_user text) returns void language sql as $$
  select set_config('test.uid', p_user, false)
$$;
-- Bob's token, saved by enable_order_tracking below.
create temp table t (token text);
grant all on t to authenticated;
set client_min_messages = notice;

-- Turning it on --------------------------------------------------------------------
set role authenticated;
select pg_temp.as_user('');
select pg_temp.fails($$select public.enable_order_tracking()$$, 'not signed in', 'signed-out people can''t turn it on');
select pg_temp.as_user('d0000000-0000-0000-0000-000000000004');
select pg_temp.fails($$select public.enable_order_tracking()$$, 'not available', 'under-13 accounts can''t turn it on');
select pg_temp.as_user('b0000000-0000-0000-0000-000000000002');
select pg_temp.check(public.order_tracking_status() is null, 'status is null while it''s off');
insert into t select public.enable_order_tracking();
select pg_temp.check((select token ~ '^[a-z0-9]{12}$' from t), 'the address token is 12 letters and digits');
select pg_temp.check(public.enable_order_tracking() = (select token from t), 'turning it on again keeps the same address');
select pg_temp.check(
  (public.order_tracking_status() ->> 'token') = (select token from t)
  and (public.order_tracking_status() ->> 'orders_30_days')::int = 0,
  'status shows the address and no orders yet');
select pg_temp.fails($$select * from public.order_forwarding$$, 'permission denied', 'the tables can''t be read directly');
select pg_temp.fails(
  $$select public.order_email_context('x')$$, 'permission denied', 'the app can''t call the Edge Function''s functions');
reset role;

-- What the Edge Function sees --------------------------------------------------------
select pg_temp.check(public.inbound_email_secret() is null, 'no secret until one is saved in Vault');
insert into vault.decrypted_secrets values ('inbound_email_secret', 'a-long-test-secret-value-1234');
select pg_temp.check(public.inbound_email_secret() = 'a-long-test-secret-value-1234', 'the Edge Function reads the secret from Vault');
set role authenticated;
select pg_temp.fails($$select public.inbound_email_secret()$$, 'permission denied', 'the app can''t read the secret');
reset role;
select pg_temp.check(public.order_email_context('nope00000000') is null, 'an unknown address is ignored');
select pg_temp.check(
  (select (public.order_email_context(upper(token)) ->> 'user_id') = 'b0000000-0000-0000-0000-000000000002' from t),
  'an address finds its owner, whatever its case');
select pg_temp.check(
  (select jsonb_array_length(public.order_email_context(token) -> 'gifts') = 2
      and (public.order_email_context(token) -> 'gifts' -> 0 ->> 'for_name') = 'Alice' from t),
  'only the person''s own gifts are matched against, with who they''re for');
update public.profiles set is_minor = true where id = 'b0000000-0000-0000-0000-000000000002';
select pg_temp.check((select public.order_email_context(token) is null from t), 'emails to an under-13 account are ignored');
update public.profiles set is_minor = false where id = 'b0000000-0000-0000-0000-000000000002';
select pg_temp.check((select public.record_gmail_forwarding_code(token, '123456789') from t), 'Gmail''s confirmation code is kept');
select pg_temp.check(not (select public.record_gmail_forwarding_code(token, 'click here') from t), 'anything else as a code is refused');
select pg_temp.check((select public.record_gmail_forwarding_code(token, null, 'https://mail-settings.google.com/mail/vf-abc') from t), 'Gmail''s confirmation link alone is kept');
select pg_temp.check(not (select public.record_gmail_forwarding_code(token, null, 'https://evil.example.com/mail/vf-abc') from t), 'a link anywhere else is refused');

-- Recording an order ---------------------------------------------------------------
select public.record_tracked_order('b0000000-0000-0000-0000-000000000002', jsonb_build_object(
  'retailer', 'Walmart', 'order_number', '2000137', 'status', 'ordered', 'ordered_on', '2026-12-16',
  'expected_on', '2026-02-31',
  'items', jsonb_build_array(
    jsonb_build_object('name', 'Red road bike 700c', 'price', 249.99, 'item_id', '22222222-0000-0000-0000-000000000001', 'match', 'linked'),
    -- Carol's claim: never Bob's to link.
    jsonb_build_object('name', 'Wool socks', 'item_id', '22222222-0000-0000-0000-000000000002', 'match', 'linked'),
    jsonb_build_object('name', 'Desk lamp, brass', 'item_id', '22222222-0000-0000-0000-000000000003', 'match', 'suggested'),
    jsonb_build_object('name', 'Phone case'))));
select pg_temp.check(
  (select stage = 'bought' and bought_at is not null from public.claims where item_id = '22222222-0000-0000-0000-000000000001'),
  'a clearly matched gift is marked bought');
select pg_temp.check(
  (select stage = 'reserved' from public.claims where item_id = '22222222-0000-0000-0000-000000000002')
  and (select match = 'none' and item_id is null from public.tracked_order_items where name = 'Wool socks'),
  'someone else''s claim is never linked or changed');
select pg_temp.check(
  (select stage = 'reserved' from public.claims where item_id = '22222222-0000-0000-0000-000000000003'),
  'a suggested match changes nothing until it''s confirmed');
select pg_temp.check(
  (select expected_on is null and ordered_on = '2026-12-16' from public.tracked_orders where order_number = '2000137'),
  'an impossible date is dropped, not an error');
select pg_temp.check(pg_temp.pushes('order_tracking', 'ExponentPushToken[bob]') = 1, 'the person gets one push per email');
select pg_temp.check(
  (select m ->> 'title' = 'Red road bike marked bought' from net.calls c, jsonb_array_elements(c.body) m
   where m ->> 'to' = 'ExponentPushToken[bob]'),
  'the push names the gift marked bought');
select pg_temp.check(pg_temp.pushes('order_tracking', 'ExponentPushToken[alice]') = 0
  and pg_temp.pushes('gift_delivered', 'ExponentPushToken[alice]') = 0, 'the list owner hears nothing while it''s on its way');

-- A shipping email for the same order.
delete from net.calls;
select public.record_tracked_order('b0000000-0000-0000-0000-000000000002', jsonb_build_object(
  'retailer', 'WALMART', 'order_number', '2000137', 'status', 'shipped', 'carrier', 'FedEx',
  'tracking_number', '7749 2210', 'tracking_url', 'javascript:alert(1)', 'expected_on', '2026-12-19',
  'items', jsonb_build_array(jsonb_build_object('name', 'red road bike 700c', 'match', 'none'))));
select pg_temp.check((select count(*) = 1 from public.tracked_orders), 'a later email updates the same order');
select pg_temp.check(
  (select status = 'shipped' and carrier = 'FedEx' and expected_on = '2026-12-19' and tracking_url is null
   from public.tracked_orders),
  'shipping details and the arrival date are updated; a non-https link is dropped');
select pg_temp.check(
  (select count(*) = 4 from public.tracked_order_items)
  and (select match = 'linked' from public.tracked_order_items where name = 'Red road bike 700c'),
  'items already on the order keep their match');
select pg_temp.check(pg_temp.pushes('order_tracking', 'ExponentPushToken[bob]') = 0, 'no push when nothing new needs doing');
-- An older email arriving late can't move the status back.
select public.record_tracked_order('b0000000-0000-0000-0000-000000000002',
  '{"retailer": "Walmart", "order_number": "2000137", "status": "ordered"}');
select pg_temp.check((select status = 'shipped' from public.tracked_orders), 'a status never moves backwards');

-- The app's side -------------------------------------------------------------------
set role authenticated;
select pg_temp.as_user('b0000000-0000-0000-0000-000000000002');
select pg_temp.check(
  jsonb_array_length(public.my_deliveries() -> 'orders') = 1
  and (select i -> 'gift' ->> 'for_name' = 'Alice' and i -> 'gift' ->> 'stage' = 'bought'
       from jsonb_array_elements(public.my_deliveries() -> 'orders' -> 0 -> 'items') i
       where i ->> 'name' = 'Red road bike 700c'),
  'Deliveries shows the order and who each gift is for');
select pg_temp.check(
  (public.order_for_gift('22222222-0000-0000-0000-000000000001') ->> 'carrier') = 'FedEx',
  'the item sheet finds the order behind a gift');
select pg_temp.as_user('a0000000-0000-0000-0000-000000000001');
select pg_temp.check(
  public.order_for_gift('22222222-0000-0000-0000-000000000001') is null
  and jsonb_array_length(public.my_deliveries() -> 'orders') = 0,
  'the list owner can''t see the order behind their gift');
select pg_temp.fails(
  $$select public.link_order_item((select id from public.tracked_order_items limit 1), '22222222-0000-0000-0000-000000000001')$$,
  'permission denied', 'other people can''t touch someone''s order items');
reset role;
create temp table lamp as select id from public.tracked_order_items where name = 'Desk lamp, brass';
create temp table socks as select id from public.tracked_order_items where name = 'Wool socks';
grant select on lamp, socks to authenticated;
set role authenticated;
select pg_temp.as_user('c0000000-0000-0000-0000-000000000003');
select pg_temp.fails(
  $$select public.dismiss_order_item((select id from socks))$$, 'order item not found',
  'someone else''s order items can''t be changed');
select pg_temp.as_user('b0000000-0000-0000-0000-000000000002');
select pg_temp.fails(
  $$select public.link_order_item((select id from socks), '22222222-0000-0000-0000-000000000002')$$,
  'not your claim', 'an item can only be linked to the person''s own gift');
select public.link_order_item((select id from lamp), '22222222-0000-0000-0000-000000000003');
reset role;
select pg_temp.check(
  (select stage = 'bought' from public.claims where item_id = '22222222-0000-0000-0000-000000000003'),
  'confirming a match marks the gift bought');
set role authenticated;
select pg_temp.as_user('b0000000-0000-0000-0000-000000000002');
select public.dismiss_order_item((select id from socks));
reset role;
select pg_temp.check(
  (select match = 'dismissed' from public.tracked_order_items where name = 'Wool socks'), '"Not a gift" is remembered');

-- Delivered -------------------------------------------------------------------------
delete from net.calls;
select public.record_tracked_order('b0000000-0000-0000-0000-000000000002',
  '{"retailer": "Walmart", "order_number": "2000137", "status": "delivered"}');
select pg_temp.check(
  (select count(*) = 2 from public.claims where claimed_by = 'b0000000-0000-0000-0000-000000000002' and stage = 'delivered'),
  'a delivered email moves the linked gifts to Delivered');
select pg_temp.check(pg_temp.pushes('gift_delivered', 'ExponentPushToken[alice]') = 2,
  'the owner gets the usual "a gift has arrived" push, once per gift');
select pg_temp.check(
  (select count(*) = 0 from net.calls c, jsonb_array_elements(c.body) m
   where m ->> 'to' = 'ExponentPushToken[alice]' and (m::text ilike '%bike%' or m::text ilike '%walmart%' or m::text ilike '%bob%')),
  'that push never says what, where from or who from');
select public.record_tracked_order('b0000000-0000-0000-0000-000000000002',
  '{"retailer": "Walmart", "order_number": "2000137", "status": "delivered"}');
select pg_temp.check(pg_temp.pushes('gift_delivered', 'ExponentPushToken[alice]') = 2, 'a repeated email doesn''t ping the owner again');

-- An order without a number is its own order; a released claim hides its link.
select public.record_tracked_order('b0000000-0000-0000-0000-000000000002',
  '{"retailer": "Etsy", "items": [{"name": "Desk lamp", "item_id": "22222222-0000-0000-0000-000000000003", "match": "suggested"}]}');
delete from public.claims where item_id = '22222222-0000-0000-0000-000000000003';
set role authenticated;
select pg_temp.as_user('b0000000-0000-0000-0000-000000000002');
select pg_temp.check(
  (select bool_and(i ->> 'match' = 'none' and i -> 'gift' = 'null'::jsonb)
   from jsonb_array_elements(public.my_deliveries() -> 'orders') o, jsonb_array_elements(o -> 'items') i
   where i ->> 'name' like 'Desk lamp%'),
  'a gift the person no longer holds isn''t shown as theirs');
select pg_temp.fails(
  $$select public.record_tracked_order('b0000000-0000-0000-0000-000000000002', '{"retailer": "X"}')$$,
  'permission denied', 'only the Edge Function can record orders');

-- Turning it off ---------------------------------------------------------------------
select public.disable_order_tracking();
reset role;
select pg_temp.check(
  (select count(*) = 0 from public.order_forwarding) and (select count(*) = 0 from public.tracked_orders)
  and (select count(*) = 0 from public.tracked_order_items),
  'turning it off deletes the address and every order');
select pg_temp.check(
  public.record_tracked_order('b0000000-0000-0000-0000-000000000002', '{"retailer": "Walmart"}') is null,
  'nothing is recorded for someone who turned it off');
