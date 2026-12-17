-- Occasion database tests (migration 026). Run with run.sh.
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
create function pg_temp.pushed_to(token text) returns int language sql as $$
  select count(*)::int from net.calls c, jsonb_array_elements(c.body) m where m ->> 'to' = token
$$;
set client_min_messages = notice;

-- Next dates ----------------------------------------------------------------------------
select pg_temp.check(public.next_occasion_date('2026-12-25', false, '2026-12-17') = '2026-12-25', 'a date still to come is the date');
select pg_temp.check(public.next_occasion_date('2025-12-25', false, '2026-12-17') = '2025-12-25', 'a one-off date stays put once it has passed');
select pg_temp.check(public.next_occasion_date('1990-03-02', true, '2026-12-17') = '2027-03-02', 'a yearly date moves on to its next time');
select pg_temp.check(public.next_occasion_date('1990-12-17', true, '2026-12-17') = '2026-12-17', 'a yearly date that is today is today');
select pg_temp.check(public.next_occasion_date('2000-02-29', true, '2027-01-10') = '2027-02-28', '29 February falls on the 28th in other years');
select pg_temp.check(public.next_occasion_date('2000-02-29', true, '2028-01-10') = '2028-02-29', '…and on the 29th in leap years');

select pg_temp.fails($$insert into public.lists (owner_id, title, occasion_kind) values (gen_random_uuid(), 'x', 'birthday')$$,
  'lists_occasion_check', 'an occasion needs a date');
select pg_temp.fails($$insert into public.lists (owner_id, title, occasion_kind, occasion_date) values (gen_random_uuid(), 'x', 'party', '2027-01-01')$$,
  'lists_occasion_check', 'only known kinds of occasion');

-- Reminders -----------------------------------------------------------------------------
-- Sam's birthday list is shared with Jo (has claimed something), Kim (hasn't)
-- and Lee (hasn't, has muted nothing).
insert into auth.users values
 ('a0000000-0000-0000-0000-000000000001'), ('b0000000-0000-0000-0000-000000000002'),
 ('c0000000-0000-0000-0000-000000000003'), ('d0000000-0000-0000-0000-000000000004');
insert into public.profiles (id, display_name, given_name) values
 ('a0000000-0000-0000-0000-000000000001', 'sam', 'Sam'),
 ('b0000000-0000-0000-0000-000000000002', 'jo', 'Jo'),
 ('c0000000-0000-0000-0000-000000000003', 'kim', 'Kim'),
 ('d0000000-0000-0000-0000-000000000004', 'lee', 'Lee');
insert into public.lists (id, owner_id, title, occasion_kind, occasion_date, occasion_repeats) values
 ('11111111-0000-0000-0000-000000000001', 'a0000000-0000-0000-0000-000000000001', 'Sam’s list', 'birthday', '1996-12-31', true),
 ('11111111-0000-0000-0000-000000000002', 'a0000000-0000-0000-0000-000000000001', 'Holiday', 'christmas', '2026-12-25', false);
update public.lists set occasion_reminders = false where id = '11111111-0000-0000-0000-000000000002';
insert into public.list_members (list_id, user_id, role) values
 ('11111111-0000-0000-0000-000000000001', 'a0000000-0000-0000-0000-000000000001', 'owner'),
 ('11111111-0000-0000-0000-000000000001', 'b0000000-0000-0000-0000-000000000002', 'member'),
 ('11111111-0000-0000-0000-000000000001', 'c0000000-0000-0000-0000-000000000003', 'member'),
 ('11111111-0000-0000-0000-000000000001', 'd0000000-0000-0000-0000-000000000004', 'member'),
 ('11111111-0000-0000-0000-000000000002', 'c0000000-0000-0000-0000-000000000003', 'member');
insert into public.items (id, list_id, owner_id, name) values
 ('22222222-0000-0000-0000-000000000001', '11111111-0000-0000-0000-000000000001', 'a0000000-0000-0000-0000-000000000001', 'Bike'),
 ('22222222-0000-0000-0000-000000000002', '11111111-0000-0000-0000-000000000001', 'a0000000-0000-0000-0000-000000000001', 'Book'),
 ('22222222-0000-0000-0000-000000000003', '11111111-0000-0000-0000-000000000001', 'a0000000-0000-0000-0000-000000000001', 'Mug');
insert into public.claims (item_id, list_id, claimed_by, list_owner_id) values
 ('22222222-0000-0000-0000-000000000001', '11111111-0000-0000-0000-000000000001', 'b0000000-0000-0000-0000-000000000002', 'a0000000-0000-0000-0000-000000000001');
insert into public.push_tokens (token, user_id, platform) values
 ('ExponentPushToken[sam]', 'a0000000-0000-0000-0000-000000000001', 'android'),
 ('ExponentPushToken[jo]', 'b0000000-0000-0000-0000-000000000002', 'android'),
 ('ExponentPushToken[kim]', 'c0000000-0000-0000-0000-000000000003', 'android'),
 ('ExponentPushToken[lee]', 'd0000000-0000-0000-0000-000000000004', 'android');
-- Lee turned occasion reminders off.
update public.profiles set notification_preferences = '{"events": {"occasion_reminder": {"enabled": false}}}'
where id = 'd0000000-0000-0000-0000-000000000004';
delete from net.calls;

select pg_temp.check(public.process_occasion_reminders('2026-12-16') = 0, 'nothing is sent on other days');
select pg_temp.check(public.process_occasion_reminders('2026-12-17') = 2, 'two weeks before, the people who haven’t claimed are reminded');
select pg_temp.check(pg_temp.pushed_to('ExponentPushToken[kim]') = 1 and pg_temp.pushed_to('ExponentPushToken[jo]') = 0
  and pg_temp.pushed_to('ExponentPushToken[sam]') = 0 and pg_temp.pushed_to('ExponentPushToken[lee]') = 0,
  'not whoever has claimed, not the owner, not someone who turned it off');
select pg_temp.check(
  (select bool_and(m ->> 'title' = 'Sam’s birthday is in 2 weeks' and m ->> 'body' = '2 gifts on the list are still unclaimed. Take a look?')
   from net.calls c, jsonb_array_elements(c.body) m),
  'the reminder names the occasion and how many gifts are left');
delete from net.calls;
select pg_temp.check(public.process_occasion_reminders('2026-12-17') = 0, 'nobody is reminded twice');
select pg_temp.check(public.process_occasion_reminders('2026-12-28') = 2, 'three days before comes a second reminder');
select pg_temp.check(public.process_occasion_reminders('2027-12-17') = 2, 'a yearly occasion reminds again next year');
select pg_temp.check(not exists (select 1 from public.occasion_reminders_sent where list_id = '11111111-0000-0000-0000-000000000002'),
  'a list with reminders off sends none');
delete from net.calls;
update public.lists set is_archived = true where id = '11111111-0000-0000-0000-000000000001';
select pg_temp.check(public.process_occasion_reminders('2028-12-17') = 0, 'an archived list sends none');

set role authenticated;
select pg_temp.fails($$select * from public.occasion_reminders_sent$$, 'permission denied', 'the app cannot read who was reminded');
select pg_temp.fails($$select public.process_occasion_reminders()$$, 'permission denied', 'the app cannot run the reminder job');
reset role;
