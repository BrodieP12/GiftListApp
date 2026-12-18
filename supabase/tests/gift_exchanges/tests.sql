-- Gift exchange (Secret Santa) database tests (migration 029). Run with run.sh.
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

-- Ana organises the office exchange; Ben, Cat and Dan join. Cat and Dan are a couple.
insert into auth.users values
 ('a0000000-0000-0000-0000-000000000001'), ('b0000000-0000-0000-0000-000000000002'),
 ('c0000000-0000-0000-0000-000000000003'), ('d0000000-0000-0000-0000-000000000004'),
 ('e0000000-0000-0000-0000-000000000005');
insert into public.profiles (id, display_name, given_name) values
 ('a0000000-0000-0000-0000-000000000001', 'ana', 'Ana'),
 ('b0000000-0000-0000-0000-000000000002', 'ben', 'Ben'),
 ('c0000000-0000-0000-0000-000000000003', 'cat', 'Cat'),
 ('d0000000-0000-0000-0000-000000000004', 'dan', 'Dan'),
 ('e0000000-0000-0000-0000-000000000005', 'eve', 'Eve');
insert into public.push_tokens (token, user_id, platform)
select 'T[' || display_name || ']', id, 'android' from public.profiles where display_name in ('ana', 'ben', 'cat', 'dan');
delete from net.calls;

set role authenticated;
select pg_temp.as_user('a0000000-0000-0000-0000-000000000001');
select pg_temp.fails($$select public.create_exchange('  ', 20, null)$$, 'Give it a name', 'an exchange needs a name');
select set_config('test.x', public.create_exchange('Office Secret Santa', 25, '2026-12-23')::text, false);
select set_config('test.code', (select code from public.my_exchanges()), false);
select pg_temp.check(current_setting('test.code') ~ '^[A-Z0-9]{7}$', 'it gets a 7-character code');
select pg_temp.check((select organiser_name = 'Ana' and member_count = 1 and status = 'open' from public.my_exchanges()),
  'the organiser is in it');
select pg_temp.fails($$select count(*) from public.gift_exchanges$$, 'permission denied', 'nobody reads exchanges directly');

select pg_temp.as_user('b0000000-0000-0000-0000-000000000002');
select pg_temp.check(public.join_exchange('nope123') is null, 'an unknown code isn’t an exchange (so the app tries it as a list)');
select pg_temp.check(public.join_exchange(lower(current_setting('test.code'))) = current_setting('test.x')::uuid, 'joining with the code');
select pg_temp.check(public.join_exchange(current_setting('test.code')) = current_setting('test.x')::uuid, 'joining twice is harmless');
select public.set_exchange_wish(current_setting('test.x')::uuid, 'Coffee, books. No candles!');
select pg_temp.as_user('e0000000-0000-0000-0000-000000000005');
select pg_temp.fails($$select public.exchange_details(current_setting('test.x')::uuid)$$, 'not found', 'outsiders can’t see it');
select pg_temp.as_user('a0000000-0000-0000-0000-000000000001');
select pg_temp.fails($$select public.draw_exchange(current_setting('test.x')::uuid)$$, 'at least 3', 'names need at least three people');
select pg_temp.as_user('c0000000-0000-0000-0000-000000000003');
select public.join_exchange(current_setting('test.code'));
select pg_temp.as_user('d0000000-0000-0000-0000-000000000004');
select public.join_exchange(current_setting('test.code'));
select public.leave_exchange(current_setting('test.x')::uuid);
select pg_temp.check(not exists (select 1 from public.my_exchanges()), 'someone can leave before the draw');
select public.join_exchange(current_setting('test.code'));

reset role;
select pg_temp.check(
  (select count(*) = 4 from public.conversation_participants p join public.gift_exchanges x on x.conversation_id = p.conversation_id
   where x.id = current_setting('test.x')::uuid),
  'everyone in it is in its chat');
set role authenticated;

-- Organising -------------------------------------------------------------------------
select pg_temp.as_user('b0000000-0000-0000-0000-000000000002');
select pg_temp.fails($$select public.set_exchange_exclusion(current_setting('test.x')::uuid, 'c0000000-0000-0000-0000-000000000003', 'd0000000-0000-0000-0000-000000000004', true)$$,
  'Only the organiser', 'only the organiser keeps pairs apart');
select pg_temp.check((select jsonb_array_length(exchange_details(current_setting('test.x')::uuid) -> 'exclusions') = 0
                      from (select public.exchange_details(current_setting('test.x')::uuid) as exchange_details) d), 'others don’t see the pairs');
select pg_temp.as_user('a0000000-0000-0000-0000-000000000001');
select public.set_exchange_exclusion(current_setting('test.x')::uuid, 'd0000000-0000-0000-0000-000000000004', 'c0000000-0000-0000-0000-000000000003', true);
select pg_temp.check(jsonb_array_length(public.exchange_details(current_setting('test.x')::uuid) -> 'exclusions') = 1, 'the organiser keeps a couple apart');
select pg_temp.fails($$select public.set_exchange_exclusion(current_setting('test.x')::uuid, 'c0000000-0000-0000-0000-000000000003', 'e0000000-0000-0000-0000-000000000005', true)$$,
  'Pick two people', 'only people in the exchange');
select public.update_exchange(current_setting('test.x')::uuid, 'Office Santa', 30, '2026-12-23');
reset role;
select pg_temp.check((select title = 'Office Santa' from public.conversations c join public.gift_exchanges x on x.conversation_id = c.id
                      where x.id = current_setting('test.x')::uuid), 'renaming it renames its chat');
set role authenticated;

-- Drawing ----------------------------------------------------------------------------
select public.draw_exchange(current_setting('test.x')::uuid);
reset role;
select pg_temp.check(
  (select count(*) = 4 and count(distinct receiver_id) = 4 and bool_and(giver_id <> receiver_id)
   from public.exchange_matches where exchange_id = current_setting('test.x')::uuid),
  'everyone gives to one other person, and everyone gets one');
select pg_temp.check(
  not exists (select 1 from public.exchange_matches
              where exchange_id = current_setting('test.x')::uuid
                and least(giver_id, receiver_id) = 'c0000000-0000-0000-0000-000000000003'
                and greatest(giver_id, receiver_id) = 'd0000000-0000-0000-0000-000000000004'),
  'the couple didn’t draw each other');
select pg_temp.check(
  (select count(*) = 4 and bool_and(m ->> 'title' = 'Names drawn for Office Santa')
   from net.calls c, jsonb_array_elements(c.body) m),
  'everyone is told names are drawn');
set role authenticated;

reset role;
select set_config('test.anas', (select receiver_id::text from public.exchange_matches
  where exchange_id = current_setting('test.x')::uuid and giver_id = 'a0000000-0000-0000-0000-000000000001'), false);
set role authenticated;
select pg_temp.as_user('a0000000-0000-0000-0000-000000000001');
select pg_temp.check(
  public.exchange_details(current_setting('test.x')::uuid) -> 'match' ->> 'user_id' = current_setting('test.anas'),
  'each person sees only who they’re getting for');
select pg_temp.fails($$select count(*) from public.exchange_matches$$, 'permission denied', '…and can’t read anyone else’s');
select pg_temp.fails($$select public.draw_exchange(current_setting('test.x')::uuid)$$, 'already been drawn', 'names are drawn once');
select pg_temp.as_user('b0000000-0000-0000-0000-000000000002');
select pg_temp.fails($$select public.leave_exchange(current_setting('test.x')::uuid)$$, 'already been drawn', 'nobody leaves after the draw');
select pg_temp.as_user('e0000000-0000-0000-0000-000000000005');
select pg_temp.fails($$select public.join_exchange(current_setting('test.code'))$$, 'already been drawn', 'nobody joins after the draw');

-- Whoever drew Ben sees his note.
reset role;
select set_config('test.santa', (select giver_id::text from public.exchange_matches
  where exchange_id = current_setting('test.x')::uuid and receiver_id = 'b0000000-0000-0000-0000-000000000002'), false);
set role authenticated;
select pg_temp.as_user(current_setting('test.santa')::uuid);
select pg_temp.check(
  public.exchange_details(current_setting('test.x')::uuid) -> 'match' ->> 'wish' = 'Coffee, books. No candles!',
  'your Santa sees your note');

-- Keeping everyone apart can be impossible.
select pg_temp.as_user('a0000000-0000-0000-0000-000000000001');
select set_config('test.y', public.create_exchange('Family', null, null)::text, false);
select set_config('test.ycode', (select code from public.my_exchanges() where id = current_setting('test.y')::uuid), false);
select pg_temp.as_user('b0000000-0000-0000-0000-000000000002');
select public.join_exchange(current_setting('test.ycode'));
select pg_temp.as_user('c0000000-0000-0000-0000-000000000003');
select public.join_exchange(current_setting('test.ycode'));
select pg_temp.as_user('a0000000-0000-0000-0000-000000000001');
select public.set_exchange_exclusion(current_setting('test.y')::uuid, 'a0000000-0000-0000-0000-000000000001', 'b0000000-0000-0000-0000-000000000002', true);
select pg_temp.fails($$select public.draw_exchange(current_setting('test.y')::uuid)$$, 'Couldn’t draw names', 'it says when pairs make a draw impossible');
select public.delete_exchange(current_setting('test.y')::uuid);
select pg_temp.check(not exists (select 1 from public.my_exchanges() where id = current_setting('test.y')::uuid), 'the organiser can delete it');
reset role;
