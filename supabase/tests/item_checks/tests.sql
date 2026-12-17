-- Dead-link and price-tracking database tests (migration 022). Run with
-- run.sh; each check prints "ok: …".
\set ON_ERROR_STOP on
set client_min_messages = warning;

-- Alice owns a list; Bob is a member; Dan is not.
insert into auth.users values
 ('a0000000-0000-0000-0000-000000000001'), ('b0000000-0000-0000-0000-000000000002'),
 ('d0000000-0000-0000-0000-000000000004');
insert into public.profiles (id, display_name) values
 ('a0000000-0000-0000-0000-000000000001', 'alice'),
 ('b0000000-0000-0000-0000-000000000002', 'bob'),
 ('d0000000-0000-0000-0000-000000000004', 'dan');
insert into public.lists (id, owner_id, title) values
 ('11111111-0000-0000-0000-000000000001', 'a0000000-0000-0000-0000-000000000001', 'Birthday'),
 ('11111111-0000-0000-0000-000000000002', 'a0000000-0000-0000-0000-000000000001', 'Old list');
update public.lists set is_archived = true where id = '11111111-0000-0000-0000-000000000002';
insert into public.list_members (list_id, user_id, role) values
 ('11111111-0000-0000-0000-000000000001', 'a0000000-0000-0000-0000-000000000001', 'owner'),
 ('11111111-0000-0000-0000-000000000001', 'b0000000-0000-0000-0000-000000000002', 'member');
insert into public.items (id, list_id, owner_id, name, url) values
 ('22222222-0000-0000-0000-000000000001', '11111111-0000-0000-0000-000000000001',
  'a0000000-0000-0000-0000-000000000001', 'Bike', 'https://shop.example.com/bike'),
 ('22222222-0000-0000-0000-000000000002', '11111111-0000-0000-0000-000000000001',
  'a0000000-0000-0000-0000-000000000001', 'Socks', null),
 ('22222222-0000-0000-0000-000000000003', '11111111-0000-0000-0000-000000000002',
  'a0000000-0000-0000-0000-000000000001', 'Archived lamp', 'https://shop.example.com/lamp');
insert into public.push_tokens (token, user_id, platform) values
 ('ExponentPushToken[alice]', 'a0000000-0000-0000-0000-000000000001', 'android'),
 ('ExponentPushToken[bob]', 'b0000000-0000-0000-0000-000000000002', 'android');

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
set client_min_messages = notice;

-- Dead links -------------------------------------------------------------------
set role service_role;
select pg_temp.check(
  (select array_agg(item_id) from public.next_item_links_to_check()) = array['22222222-0000-0000-0000-000000000001'::uuid],
  'only items with a link on live lists are due a check');

select pg_temp.check(
  public.record_item_link_check('22222222-0000-0000-0000-000000000001', 'https://shop.example.com/bike', 'broken', 404, 'not_found') = 'unknown',
  'one broken answer is not enough to call a link broken');
select pg_temp.check(
  not exists (select 1 from public.next_item_links_to_check()),
  'a first broken answer waits a day before the re-check');
reset role;
update public.item_link_checks set checked_at = now() - interval '1 day';
set role service_role;
select pg_temp.check(
  exists (select 1 from public.next_item_links_to_check()),
  'a first broken answer is re-checked the next day');
select pg_temp.check(
  public.record_item_link_check('22222222-0000-0000-0000-000000000001', 'https://shop.example.com/bike', 'unknown', 403, 'blocked') = 'unknown',
  'a blocked check in between changes nothing');
select pg_temp.check(
  public.record_item_link_check('22222222-0000-0000-0000-000000000001', 'https://shop.example.com/bike', 'broken', 404, 'not_found') = 'broken',
  'two broken answers in a row mark the link broken');
select pg_temp.check(
  public.record_item_link_check('22222222-0000-0000-0000-000000000001', 'https://shop.example.com/bike', 'unknown', null, 'timeout') = 'broken',
  'a timeout keeps it broken');
select pg_temp.check(
  public.record_item_link_check('22222222-0000-0000-0000-000000000001', 'https://shop.example.com/other', 'ok') is null,
  'a result for a link the item no longer has is ignored');
select pg_temp.fails(
  $$select public.record_item_link_check('22222222-0000-0000-0000-000000000001', 'https://shop.example.com/bike', 'gone')$$,
  'Invalid link check result', 'an unknown result is rejected');
reset role;

set role authenticated;
set test.uid = 'b0000000-0000-0000-0000-000000000002';
select pg_temp.check(
  (select status from public.item_link_checks where item_id = '22222222-0000-0000-0000-000000000001') = 'broken',
  'list members can see a broken link');
set test.uid = 'd0000000-0000-0000-0000-000000000004';
select pg_temp.check(
  not exists (select 1 from public.item_link_checks),
  'people outside the list cannot');
select pg_temp.fails(
  $$insert into public.item_link_checks (item_id, url) values ('22222222-0000-0000-0000-000000000002', 'https://x.example')$$,
  'permission denied', 'nobody can write link checks from the app');
select pg_temp.fails(
  $$select public.record_item_link_check('22222222-0000-0000-0000-000000000001', 'https://shop.example.com/bike', 'ok')$$,
  'permission denied', 'the app cannot call the checker functions');
reset role;

-- Editing the link hides the old result and makes it due again.
update public.items set url = 'https://shop.example.com/bike-v2' where id = '22222222-0000-0000-0000-000000000001';
set role authenticated;
set test.uid = 'a0000000-0000-0000-0000-000000000001';
select pg_temp.check(
  not exists (select 1 from public.item_link_checks),
  'an edited link hides the old result');
reset role;
set role service_role;
select pg_temp.check(
  exists (select 1 from public.next_item_links_to_check()),
  'an edited link is due a check straight away');
select pg_temp.check(
  public.record_item_link_check('22222222-0000-0000-0000-000000000001', 'https://shop.example.com/bike-v2', 'broken', 404) = 'unknown',
  'the broken count starts again for a new link');
select pg_temp.check(
  public.record_item_link_check('22222222-0000-0000-0000-000000000001', 'https://shop.example.com/bike-v2', 'ok', 200) = 'ok',
  'a working answer clears it');
reset role;
update public.items set url = 'https://shop.example.com/bike' where id = '22222222-0000-0000-0000-000000000001';

-- Price alerts -----------------------------------------------------------------
set role authenticated;
set test.uid = 'b0000000-0000-0000-0000-000000000002';
insert into public.price_alerts (item_id, target_price) values ('22222222-0000-0000-0000-000000000001', 200);
select pg_temp.check(
  (select user_id from public.price_alerts) = 'b0000000-0000-0000-0000-000000000002',
  'a member can watch a price, as themselves');
select pg_temp.fails(
  $$update public.price_alerts set last_notified_price = 1$$,
  'permission denied', 'the app cannot fake when an alert fired');
select pg_temp.fails(
  $$insert into public.price_alerts (item_id, user_id, target_price) values ('22222222-0000-0000-0000-000000000002', 'a0000000-0000-0000-0000-000000000001', 5)$$,
  'permission denied', 'nobody can set an alert for someone else');
select pg_temp.fails(
  $$insert into public.price_alerts (item_id, target_price) values ('22222222-0000-0000-0000-000000000001', 0)$$,
  'price_alerts_target_price_check', 'the target must be above zero');

set test.uid = 'a0000000-0000-0000-0000-000000000001';
select pg_temp.check(
  not exists (select 1 from public.price_alerts),
  'the list owner cannot see who watches what');
set test.uid = 'd0000000-0000-0000-0000-000000000004';
select pg_temp.fails(
  $$insert into public.price_alerts (item_id, target_price) values ('22222222-0000-0000-0000-000000000001', 100)$$,
  'row-level security', 'people outside the list cannot watch its items');
reset role;

-- Price checks -----------------------------------------------------------------
set role service_role;
select pg_temp.check(
  (select array_agg(item_id) from public.next_prices_to_check()) = array['22222222-0000-0000-0000-000000000001'::uuid],
  'only watched items are due a price check');
select pg_temp.check(
  public.record_item_price('22222222-0000-0000-0000-000000000001', 'https://shop.example.com/bike', 249.99, 'usd') = 0,
  'no alert above the target');
select pg_temp.check(
  not exists (select 1 from public.next_prices_to_check()),
  'a checked price waits about a day');
select pg_temp.check(
  public.record_item_price('22222222-0000-0000-0000-000000000001', 'https://shop.example.com/bike', 199.5, 'USD') = 1,
  'a price at or under the target alerts the watcher');
select pg_temp.check(
  (select body ->> 0 from net.calls order by id desc limit 1)::jsonb ->> 'to' = 'ExponentPushToken[bob]'
  and (select body -> 0 ->> 'body' from net.calls order by id desc limit 1) = '"Bike" is now $199.50.'
  and (select body -> 0 -> 'data' ->> 'eventType' from net.calls order by id desc limit 1) = 'price_drop',
  'the push goes to the watcher only, with the new price');
select pg_temp.check(
  public.record_item_price('22222222-0000-0000-0000-000000000001', 'https://shop.example.com/bike', 199.5, 'USD') = 0,
  'the same price does not alert twice');
select pg_temp.check(
  public.record_item_price('22222222-0000-0000-0000-000000000001', 'https://shop.example.com/bike', 180, 'USD') = 1,
  'a new low alerts again');
select pg_temp.check(
  public.record_item_price('22222222-0000-0000-0000-000000000001', 'https://shop.example.com/bike', 210, 'USD') = 0
  and public.record_item_price('22222222-0000-0000-0000-000000000001', 'https://shop.example.com/bike', 190, 'USD') = 1,
  'going back above the target lets the next drop alert');
select pg_temp.check(
  public.record_item_price('22222222-0000-0000-0000-000000000001', 'https://shop.example.com/bike', 150, 'EUR') = 1,
  'a drop in another currency alerts');
select pg_temp.check(
  (select body -> 0 ->> 'body' from net.calls order by id desc limit 1) = '"Bike" is now 150.00 EUR.',
  'other currencies are named, not shown with $');
select pg_temp.check(
  public.record_item_price('22222222-0000-0000-0000-000000000001', 'https://shop.example.com/old', 1, 'USD') = 0,
  'a price for a link the item no longer has is ignored');

select public.record_item_price('22222222-0000-0000-0000-000000000001', 'https://shop.example.com/bike', null);
select public.record_item_price('22222222-0000-0000-0000-000000000001', 'https://shop.example.com/bike', null);
select public.record_item_price('22222222-0000-0000-0000-000000000001', 'https://shop.example.com/bike', null);
reset role;
update public.item_price_checks set checked_at = now() - interval '2 days';
set role service_role;
select pg_temp.check(
  (select failures from public.item_price_checks) = 3 and not exists (select 1 from public.next_prices_to_check()),
  'a page that keeps giving no price is tried weekly');
reset role;

-- Bob leaves the list: no more alerts for him.
delete from public.list_members where user_id = 'b0000000-0000-0000-0000-000000000002';
set role service_role;
select pg_temp.check(
  public.record_item_price('22222222-0000-0000-0000-000000000001', 'https://shop.example.com/bike', 100, 'USD') = 0,
  'someone who left the list is not alerted');
reset role;

set role authenticated;
set test.uid = 'a0000000-0000-0000-0000-000000000001';
select pg_temp.check(
  (select count(*) from public.price_history) = 8,
  'the owner sees the price history');
set test.uid = 'd0000000-0000-0000-0000-000000000004';
select pg_temp.check(
  not exists (select 1 from public.price_history),
  'people outside the list do not');
reset role;

-- Changing the target lets the alert fire again; the cap is 50 active alerts.
insert into public.list_members (list_id, user_id, role)
values ('11111111-0000-0000-0000-000000000001', 'b0000000-0000-0000-0000-000000000002', 'member');
set role authenticated;
set test.uid = 'b0000000-0000-0000-0000-000000000002';
update public.price_alerts set target_price = 120;
select pg_temp.check(
  (select last_notified_price is null from public.price_alerts),
  'a new target clears when the alert last fired');
reset role;

insert into public.items (list_id, owner_id, name, url)
select '11111111-0000-0000-0000-000000000001', 'a0000000-0000-0000-0000-000000000001', 'Item ' || n, 'https://shop.example.com/' || n
from generate_series(1, 50) as n;
set role authenticated;
set test.uid = 'b0000000-0000-0000-0000-000000000002';
insert into public.price_alerts (item_id, target_price)
select id, 10 from public.items where name like 'Item %' and name <> 'Item 50';
select pg_temp.fails(
  $$insert into public.price_alerts (item_id, target_price) select id, 10 from public.items where name = 'Item 50'$$,
  'up to 50 prices', 'nobody can watch more than 50 prices');
update public.price_alerts set is_active = false where target_price = 10 and item_id = (select id from public.items where name = 'Item 1');
insert into public.price_alerts (item_id, target_price) select id, 10 from public.items where name = 'Item 50';
select pg_temp.check(true, 'pausing one makes room for another');
reset role;
