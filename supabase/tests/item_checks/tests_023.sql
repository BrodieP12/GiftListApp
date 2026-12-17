-- Other shops, shop icons and latest prices (migration 023). Runs after
-- tests.sql, on its data. Each check prints "ok: …".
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
set client_min_messages = notice;

insert into public.item_offers (item_id, url, search_query, offers) values
 ('22222222-0000-0000-0000-000000000001', 'https://shop.example.com/bike', 'red bike',
  '[{"domain":"walmart.com","price":159.99}]');

set role authenticated;
set test.uid = 'b0000000-0000-0000-0000-000000000002';
select pg_temp.check(
  (select offers -> 0 ->> 'domain' from public.item_offers) = 'walmart.com',
  'list members see other shops for an item');
select pg_temp.fails(
  $$insert into public.item_offers (item_id, url) values ('22222222-0000-0000-0000-000000000002', null)$$,
  'permission denied', 'nobody can write offers from the app');
select pg_temp.check(
  (select count(*) from public.latest_item_prices(array['22222222-0000-0000-0000-000000000001'::uuid])) = 1
  and (select price from public.latest_item_prices(array['22222222-0000-0000-0000-000000000001'::uuid])) = 100,
  'latest_item_prices gives the newest price per item');
select pg_temp.fails(
  $$select public.use_offer_lookup('b0000000-0000-0000-0000-000000000002')$$,
  'permission denied', 'the app cannot spend lookups directly');
set test.uid = 'd0000000-0000-0000-0000-000000000004';
select pg_temp.check(not exists (select 1 from public.item_offers), 'people outside the list do not see them');
select pg_temp.check(
  not exists (select 1 from public.latest_item_prices(array['22222222-0000-0000-0000-000000000001'::uuid])),
  'nor its prices');
reset role;

update public.items set url = 'https://shop.example.com/bike-new' where id = '22222222-0000-0000-0000-000000000001';
set role authenticated;
set test.uid = 'b0000000-0000-0000-0000-000000000002';
select pg_temp.check(not exists (select 1 from public.item_offers), 'an edited link hides old offers');
reset role;
update public.items set url = 'https://shop.example.com/bike' where id = '22222222-0000-0000-0000-000000000001';

set role service_role;
select pg_temp.check(
  (select bool_and(public.use_offer_lookup('b0000000-0000-0000-0000-000000000002', 3)) from generate_series(1, 3))
  and not public.use_offer_lookup('b0000000-0000-0000-0000-000000000002', 3),
  'lookups stop at the daily limit');
reset role;

insert into public.retailer_icons (domain, object_path) values ('walmart.com', 'walmart.com');
select pg_temp.fails(
  $$insert into public.retailer_icons (domain) values ('../etc')$$,
  'retailer_icons_domain_check', 'icon domains must be plain host names');
set role authenticated;
set test.uid = 'd0000000-0000-0000-0000-000000000004';
select pg_temp.check((select object_path from public.retailer_icons) = 'walmart.com', 'anyone signed in can read shop icons');
reset role;
select pg_temp.check(
  (select public and file_size_limit = 262144 from storage.buckets where id = 'retailer-icons'),
  'the icon bucket is public and small');
