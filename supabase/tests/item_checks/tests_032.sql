-- One daily search allowance per account (migration 032). Runs after
-- tests_023.sql, on its data. Each check prints "ok: …".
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
delete from public.offer_lookups;

select pg_temp.check(public.search_daily_limit() = 20, 'everyone starts with 20 searches a day');
update public.app_config set value = '{"per_day": 3}' where key = 'search_limits';
select pg_temp.check(public.search_daily_limit() = 3, 'the allowance can be changed in app_config');

-- Dan (d…4) searches.
select pg_temp.check(
  (select bool_and(public.use_search('d0000000-0000-0000-0000-000000000004')) from generate_series(1, 3)),
  'searches are allowed up to the allowance');
select pg_temp.check(not public.use_search('d0000000-0000-0000-0000-000000000004'), 'one more is refused');
select pg_temp.check(
  (select count = 3 from public.offer_lookups where user_id = 'd0000000-0000-0000-0000-000000000004'),
  'refused searches aren''t counted');
select pg_temp.check(public.use_search('b0000000-0000-0000-0000-000000000002'), 'each account has its own allowance');
select pg_temp.check(not public.use_offer_lookup('d0000000-0000-0000-0000-000000000004', 3),
  '"See where it''s sold" shares the same count');

set role authenticated;
set test.uid = 'd0000000-0000-0000-0000-000000000004';
select pg_temp.check(
  (public.my_search_allowance() ->> 'limit')::int = 3 and (public.my_search_allowance() ->> 'used')::int = 3
  and (public.my_search_allowance() ->> 'resets_at')::timestamptz > now(),
  'the app sees the allowance, what''s used and when it resets');
set test.uid = 'b0000000-0000-0000-0000-000000000002';
select pg_temp.check((public.my_search_allowance() ->> 'used')::int = 1, 'each person sees only their own count');
select pg_temp.fails($$select public.use_search('b0000000-0000-0000-0000-000000000002')$$,
  'permission denied', 'the app can''t count searches itself');
reset role;
update public.app_config set value = '{"per_day": "lots"}' where key = 'search_limits';
select pg_temp.check(public.search_daily_limit() = 20, 'a bad setting falls back to 20');
