-- Claim-stage database tests (migration 024). Run with run.sh; each check
-- prints "ok: …".
\set ON_ERROR_STOP on
set client_min_messages = warning;

-- Alice owns a list; Bob and Carol are givers on it.
insert into auth.users values
 ('a0000000-0000-0000-0000-000000000001'), ('b0000000-0000-0000-0000-000000000002'),
 ('c0000000-0000-0000-0000-000000000003');
insert into public.profiles (id, display_name) values
 ('a0000000-0000-0000-0000-000000000001', 'alice'),
 ('b0000000-0000-0000-0000-000000000002', 'bob'),
 ('c0000000-0000-0000-0000-000000000003', 'carol');
insert into public.lists (id, owner_id, title) values
 ('11111111-0000-0000-0000-000000000001', 'a0000000-0000-0000-0000-000000000001', 'Birthday');
insert into public.list_members (list_id, user_id, role) values
 ('11111111-0000-0000-0000-000000000001', 'a0000000-0000-0000-0000-000000000001', 'owner'),
 ('11111111-0000-0000-0000-000000000001', 'b0000000-0000-0000-0000-000000000002', 'member'),
 ('11111111-0000-0000-0000-000000000001', 'c0000000-0000-0000-0000-000000000003', 'member');
insert into public.items (id, list_id, owner_id, name) values
 ('22222222-0000-0000-0000-000000000001', '11111111-0000-0000-0000-000000000001', 'a0000000-0000-0000-0000-000000000001', 'Bike'),
 ('22222222-0000-0000-0000-000000000002', '11111111-0000-0000-0000-000000000001', 'a0000000-0000-0000-0000-000000000001', 'Socks'),
 ('22222222-0000-0000-0000-000000000003', '11111111-0000-0000-0000-000000000001', 'a0000000-0000-0000-0000-000000000001', 'Lamp'),
 ('22222222-0000-0000-0000-000000000004', '11111111-0000-0000-0000-000000000001', 'a0000000-0000-0000-0000-000000000001', 'Book');
insert into public.push_tokens (token, user_id, platform) values
 ('ExponentPushToken[alice]', 'a0000000-0000-0000-0000-000000000001', 'android'),
 ('ExponentPushToken[bob]', 'b0000000-0000-0000-0000-000000000002', 'android'),
 ('ExponentPushToken[carol]', 'c0000000-0000-0000-0000-000000000003', 'android');

-- A claim made before 024 (or by an older app) and three made by the new app.
insert into public.claims (item_id, list_id, claimed_by, list_owner_id, claimed_at)
values ('22222222-0000-0000-0000-000000000002', '11111111-0000-0000-0000-000000000001',
        'c0000000-0000-0000-0000-000000000003', 'a0000000-0000-0000-0000-000000000001', now() - interval '30 days');
insert into public.claims (item_id, list_id, claimed_by, list_owner_id, claimed_at, auto_release) values
 ('22222222-0000-0000-0000-000000000001', '11111111-0000-0000-0000-000000000001',
  'b0000000-0000-0000-0000-000000000002', 'a0000000-0000-0000-0000-000000000001', now(), true),
 ('22222222-0000-0000-0000-000000000003', '11111111-0000-0000-0000-000000000001',
  'b0000000-0000-0000-0000-000000000002', 'a0000000-0000-0000-0000-000000000001', now() - interval '11 days', true),
 ('22222222-0000-0000-0000-000000000004', '11111111-0000-0000-0000-000000000001',
  'b0000000-0000-0000-0000-000000000002', 'a0000000-0000-0000-0000-000000000001', now() - interval '20 days', true);
update public.claims set stage = 'bought', bought_at = now() where item_id = '22222222-0000-0000-0000-000000000004';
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
-- Pushes sent for an event, to a token.
create function pg_temp.pushes(p_event text, p_token text) returns bigint language sql as $$
  select count(*) from net.calls c, jsonb_array_elements(c.body) m
  where m -> 'data' ->> 'eventType' = p_event and m ->> 'to' = p_token
$$;
set client_min_messages = notice;

-- Defaults ---------------------------------------------------------------------
select pg_temp.check(
  (select stage = 'reserved' and not auto_release from public.claims where item_id = '22222222-0000-0000-0000-000000000002'),
  'claims from before 024 are Reserved and never released automatically');
select pg_temp.fails(
  $$update public.claims set stage = 'shipped' where item_id = '22222222-0000-0000-0000-000000000002'$$,
  'claims_stage_check', 'only the three stages are allowed');

-- set_claim_stage ------------------------------------------------------------------
set role authenticated;
select pg_temp.fails(
  $$select public.set_claim_stage('22222222-0000-0000-0000-000000000001', 'bought')$$,
  'not signed in', 'signed-out callers cannot change a stage');
select set_config('test.uid', 'c0000000-0000-0000-0000-000000000003', false);
select pg_temp.fails(
  $$select public.set_claim_stage('22222222-0000-0000-0000-000000000001', 'bought')$$,
  'not your claim', 'nobody can change someone else''s claim');
select set_config('test.uid', 'a0000000-0000-0000-0000-000000000001', false);
select pg_temp.fails(
  $$select public.set_claim_stage('22222222-0000-0000-0000-000000000001', 'delivered')$$,
  'not your claim', 'the list owner cannot change a claim');
select set_config('test.uid', 'b0000000-0000-0000-0000-000000000002', false);
select pg_temp.fails(
  $$select public.set_claim_stage('22222222-0000-0000-0000-000000000001', 'shipped')$$,
  'unknown stage', 'unknown stages are refused');

select public.set_claim_stage('22222222-0000-0000-0000-000000000001', 'bought');
reset role;
select pg_temp.check(
  (select stage = 'bought' and bought_at is not null and delivered_at is null
   from public.claims where item_id = '22222222-0000-0000-0000-000000000001'),
  'the claimer can mark it bought');
select pg_temp.check(pg_temp.pushes('gift_delivered', 'ExponentPushToken[alice]') = 0,
  'buying it tells the owner nothing');

set role authenticated;
select public.set_claim_stage('22222222-0000-0000-0000-000000000001', 'delivered');
reset role;
select pg_temp.check(
  (select stage = 'delivered' and delivered_at is not null and owner_notified_at is not null
   from public.claims where item_id = '22222222-0000-0000-0000-000000000001'),
  'the claimer can mark it delivered');
select pg_temp.check(pg_temp.pushes('gift_delivered', 'ExponentPushToken[alice]') = 1,
  'the owner hears a gift has arrived');
select pg_temp.check(pg_temp.pushes('gift_delivered', 'ExponentPushToken[carol]') = 0
  and pg_temp.pushes('gift_delivered', 'ExponentPushToken[bob]') = 0,
  'only the owner hears it');
select pg_temp.check(
  (select bool_and(m::text not like '%Bike%' and m::text not like '%bob%' and m -> 'data' ->> 'itemId' is null)
   from net.calls c, jsonb_array_elements(c.body) m where m -> 'data' ->> 'eventType' = 'gift_delivered'),
  'the arrival push says neither what nor from whom');

set role authenticated;
select public.set_claim_stage('22222222-0000-0000-0000-000000000001', 'bought');
select public.set_claim_stage('22222222-0000-0000-0000-000000000001', 'delivered');
reset role;
select pg_temp.check(pg_temp.pushes('gift_delivered', 'ExponentPushToken[alice]') = 1,
  'the owner hears it once, however often it is marked delivered');

set role authenticated;
select public.set_claim_stage('22222222-0000-0000-0000-000000000001', 'reserved');
reset role;
select pg_temp.check(
  (select stage = 'reserved' and bought_at is null and delivered_at is null and not auto_release
   from public.claims where item_id = '22222222-0000-0000-0000-000000000001'),
  'stepping back to Reserved clears the later stages and stops automatic release');

-- Reminders and release ------------------------------------------------------------
set role authenticated;
select pg_temp.fails($$select * from public.process_claim_reservations()$$,
  'permission denied', 'people cannot run the reminder job');
reset role;

select pg_temp.check(
  (select reminded = 1 and released = 0 from public.process_claim_reservations()),
  'a reservation left 10 days gets a reminder');
select pg_temp.check(pg_temp.pushes('claim_reminder', 'ExponentPushToken[bob]') = 1,
  'the reminder goes to the person who reserved it');
select pg_temp.check(
  (select reminded_at is not null from public.claims where item_id = '22222222-0000-0000-0000-000000000003'),
  'the reminder is recorded');
select pg_temp.check(
  (select reminded_at is null from public.claims where item_id = '22222222-0000-0000-0000-000000000002'),
  'old claims get no reminder');

select pg_temp.check(
  (select reminded = 0 and released = 0 from public.process_claim_reservations()),
  'one reminder only, and nothing is released straight after it');
select pg_temp.check(pg_temp.pushes('claim_reminder', 'ExponentPushToken[bob]') = 1,
  'no second reminder');

update public.claims set reminded_at = now() - interval '5 days'
where item_id = '22222222-0000-0000-0000-000000000003';
select pg_temp.check(
  (select released = 1 from public.process_claim_reservations()),
  'a reservation is released 4 days after its reminder');
select pg_temp.check(
  not exists (select 1 from public.claims where item_id = '22222222-0000-0000-0000-000000000003'),
  'the released item is free to claim again');
select pg_temp.check(
  exists (select 1 from public.claims where item_id = '22222222-0000-0000-0000-000000000004')
  and exists (select 1 from public.claims where item_id = '22222222-0000-0000-0000-000000000002'),
  'bought gifts and old claims are never released');

-- Nothing is released without a reminder first, even if the job missed days.
update public.claims set stage = 'reserved', auto_release = true, reminded_at = null,
  claimed_at = now() - interval '40 days'
where item_id = '22222222-0000-0000-0000-000000000001';
select pg_temp.check(
  (select reminded = 1 and released = 0 from public.process_claim_reservations()),
  'a long-overdue reservation is reminded before it is released');
