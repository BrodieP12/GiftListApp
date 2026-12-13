-- Push-notification database tests. Run with run.sh; each check prints "ok: …".
\set ON_ERROR_STOP on
set client_min_messages = warning;

-- People: Alice (list owner), Bob and Cara (givers), Dan (no app token).
insert into auth.users values
 ('a0000000-0000-0000-0000-000000000001'), ('b0000000-0000-0000-0000-000000000002'),
 ('c0000000-0000-0000-0000-000000000003'), ('d0000000-0000-0000-0000-000000000004');
insert into public.profiles (id, display_name, given_name, family_name, email) values
 ('a0000000-0000-0000-0000-000000000001', 'alice', null, null, 'alice@example.com'),
 ('b0000000-0000-0000-0000-000000000002', null, 'Bob', 'Jones', 'bob@example.com'),
 ('c0000000-0000-0000-0000-000000000003', null, null, null, 'cara@example.com'),
 ('d0000000-0000-0000-0000-000000000004', 'dan', null, null, null);

create function pg_temp.check(ok boolean, what text) returns void language plpgsql as $$
begin
  if not coalesce(ok, false) then raise exception 'FAILED: %', what; end if;
  raise notice 'ok: %', what;
end $$;
set client_min_messages = notice;

-- Registering tokens ---------------------------------------------------------
set role authenticated;
set test.uid = 'a0000000-0000-0000-0000-000000000001';
select public.register_push_token('ExponentPushToken[alice]', 'android');
set test.uid = 'b0000000-0000-0000-0000-000000000002';
select public.register_push_token('ExponentPushToken[bob]', 'android');
set test.uid = 'c0000000-0000-0000-0000-000000000003';
select public.register_push_token('ExponentPushToken[cara]', 'android');
select public.register_push_token('ExpoPushToken[cara-tablet]', 'android');

do $$ begin
  begin
    perform public.register_push_token('not-a-token', 'android');
    raise exception 'FAILED: bad token accepted';
  exception when others then
    if sqlerrm not like '%Invalid push token%' then raise; end if;
  end;
  raise notice 'ok: a malformed token is rejected';
end $$;

do $$ begin
  begin
    perform 1 from public.push_tokens;
    raise exception 'FAILED: users can read push_tokens';
  exception when insufficient_privilege then null; end;
  begin
    perform public.send_push(array['b0000000-0000-0000-0000-000000000002'::uuid], 'new_message', 'spam', 'spam', '{}');
    raise exception 'FAILED: users can call send_push';
  exception when insufficient_privilege then null; end;
  raise notice 'ok: users cannot read tokens or call send_push';
end $$;

set test.uid = '';
do $$ begin
  begin
    perform public.register_push_token('ExponentPushToken[anon]', 'android');
    raise exception 'FAILED: signed-out registration accepted';
  exception when others then
    if sqlerrm not like '%Not signed in%' then raise; end if;
  end;
  raise notice 'ok: signed-out users cannot register';
end $$;
reset role;

select pg_temp.check((select count(*) from public.push_tokens) = 4, 'four tokens saved');

create function pg_temp.last_call() returns jsonb language sql as $$
  select body from net.calls order by id desc limit 1 $$;
create function pg_temp.calls() returns bigint language sql as $$ select count(*) from net.calls $$;
create function pg_temp.recipients(b jsonb) returns text language sql as $$
  select string_agg(m->>'to', ',' order by m->>'to') from jsonb_array_elements(b) m $$;

-- Friends --------------------------------------------------------------------
insert into public.friends (id, requester_id, addressee_id, status) values
 ('f0000000-0000-0000-0000-000000000001', 'a0000000-0000-0000-0000-000000000001', 'b0000000-0000-0000-0000-000000000002', 'pending');
select pg_temp.check(pg_temp.recipients(pg_temp.last_call()) = 'ExponentPushToken[bob]', 'friend request goes to the addressee');
select pg_temp.check(pg_temp.last_call()->0->>'title' = 'New Friend Request'
  and pg_temp.last_call()->0->>'body' = 'alice sent you a friend request.', 'friend request wording');
select pg_temp.check(pg_temp.last_call()->0->>'channelId' = 'giftlist_urgent'
  and pg_temp.last_call()->0->>'priority' = 'high' and pg_temp.last_call()->0->>'sound' = 'default', 'friend request is urgent');
select pg_temp.check(pg_temp.last_call()->0->'data' @> '{"eventType":"friend_request_received","friendRowId":"f0000000-0000-0000-0000-000000000001","source":"push","notificationKind":"urgent"}',
  'friend request data lets the app navigate and hide it in the foreground');
select pg_temp.check((select url from net.calls order by id desc limit 1) = 'https://exp.host/--/api/v2/push/send', 'sent to Expo');

update public.friends set status = 'accepted' where id = 'f0000000-0000-0000-0000-000000000001';
select pg_temp.check(pg_temp.recipients(pg_temp.last_call()) = 'ExponentPushToken[alice]'
  and pg_temp.last_call()->0->>'body' = 'Bob Jones accepted your friend request!', 'acceptance goes to the requester, full name used');
select pg_temp.check(pg_temp.last_call()->0->>'channelId' = 'giftlist_standard', 'acceptance is standard');
select pg_temp.calls() as before \gset
update public.friends set status = 'accepted' where id = 'f0000000-0000-0000-0000-000000000001';
select pg_temp.check(pg_temp.calls() = :before, 're-saving an accepted request sends nothing');

-- Messages -------------------------------------------------------------------
insert into public.conversation_participants values
 ('11111111-0000-0000-0000-000000000001', 'a0000000-0000-0000-0000-000000000001'),
 ('11111111-0000-0000-0000-000000000001', 'b0000000-0000-0000-0000-000000000002'),
 ('11111111-0000-0000-0000-000000000001', 'c0000000-0000-0000-0000-000000000003');
insert into public.messages (conversation_id, sender_id, content) values
 ('11111111-0000-0000-0000-000000000001', 'a0000000-0000-0000-0000-000000000001', '  Did you see the list?  ');
select pg_temp.check(pg_temp.recipients(pg_temp.last_call()) = 'ExpoPushToken[cara-tablet],ExponentPushToken[bob],ExponentPushToken[cara]',
  'message goes to every device of every other participant, not the sender');
select pg_temp.check(pg_temp.last_call()->0->>'title' = 'Message from alice' and pg_temp.last_call()->0->>'body' = 'Did you see the list?', 'message wording');
insert into public.messages (conversation_id, sender_id, content) values
 ('11111111-0000-0000-0000-000000000001', 'b0000000-0000-0000-0000-000000000002', repeat('x', 300));
select pg_temp.check(length(pg_temp.last_call()->0->>'body') = 140 and pg_temp.last_call()->0->>'body' like '%…', 'long messages are cut to 140 characters');
select pg_temp.check(pg_temp.last_call()->0->>'title' = 'Message from Bob Jones', 'sender name falls back to full name');
update public.profiles set display_name = null where id = 'c0000000-0000-0000-0000-000000000003';
insert into public.messages (conversation_id, sender_id, content) values
 ('11111111-0000-0000-0000-000000000001', 'c0000000-0000-0000-0000-000000000003', 'hi');
select pg_temp.check(pg_temp.last_call()->0->>'title' = 'Message from Someone', 'never shows an email address');

-- Lists, items, members ---------------------------------------------------------
insert into public.lists (id, owner_id, title) values ('22222222-0000-0000-0000-000000000001', 'a0000000-0000-0000-0000-000000000001', 'Birthday');
insert into public.lists (id, owner_id, title, is_private) values ('22222222-0000-0000-0000-000000000002', 'a0000000-0000-0000-0000-000000000001', 'Secret', true);
insert into public.list_members values ('22222222-0000-0000-0000-000000000001', 'a0000000-0000-0000-0000-000000000001', 'owner');
select pg_temp.calls() as before \gset
select pg_temp.check(pg_temp.calls() = :before, 'the owner being added to their own list sends nothing');
insert into public.list_members values ('22222222-0000-0000-0000-000000000001', 'b0000000-0000-0000-0000-000000000002', 'member');
select pg_temp.check(pg_temp.recipients(pg_temp.last_call()) = 'ExponentPushToken[alice]'
  and pg_temp.last_call()->0->>'body' = 'Bob Jones joined your list "Birthday".', 'list owner hears that someone joined');
insert into public.list_members values ('22222222-0000-0000-0000-000000000001', 'c0000000-0000-0000-0000-000000000003', 'member');

insert into public.items (id, list_id, owner_id, name) values
 ('33333333-0000-0000-0000-000000000001', '22222222-0000-0000-0000-000000000001', 'a0000000-0000-0000-0000-000000000001', 'Espresso Grinder');
select pg_temp.check(pg_temp.recipients(pg_temp.last_call()) = 'ExpoPushToken[cara-tablet],ExponentPushToken[bob],ExponentPushToken[cara]',
  'new item goes to list members, not the owner');
select pg_temp.check(pg_temp.last_call()->0->>'title' = 'New Gift on Birthday'
  and pg_temp.last_call()->0->>'body' = 'alice added "Espresso Grinder" to Birthday.', 'new item wording');
select pg_temp.check(pg_temp.last_call()->0->'data' @> '{"listId":"22222222-0000-0000-0000-000000000001","ownerId":"a0000000-0000-0000-0000-000000000001"}', 'new item opens the list');
select pg_temp.calls() as before \gset
insert into public.items (list_id, owner_id, name) values ('22222222-0000-0000-0000-000000000002', 'a0000000-0000-0000-0000-000000000001', 'Hidden');
select pg_temp.check(pg_temp.calls() = :before, 'items on private lists send nothing');

-- Claims -----------------------------------------------------------------------
insert into public.claims values ('33333333-0000-0000-0000-000000000001', '22222222-0000-0000-0000-000000000001',
  'c0000000-0000-0000-0000-000000000003', 'a0000000-0000-0000-0000-000000000001');
select pg_temp.check(pg_temp.calls() = :before, 'claim alerts are off by default');
delete from public.claims;
update public.profiles set notification_preferences = '{"events":{"item_claimed":{"enabled":true},"item_unclaimed":{"enabled":true}}}'
  where id in ('a0000000-0000-0000-0000-000000000001', 'b0000000-0000-0000-0000-000000000002');
insert into public.claims values ('33333333-0000-0000-0000-000000000001', '22222222-0000-0000-0000-000000000001',
  'c0000000-0000-0000-0000-000000000003', 'a0000000-0000-0000-0000-000000000001');
select pg_temp.check(pg_temp.recipients(pg_temp.last_call()) = 'ExponentPushToken[bob]',
  'claims reach other givers who opted in, never the owner or the claimer');
select pg_temp.check(pg_temp.last_call()->0->>'body' = 'Someone claimed "Espresso Grinder" on Birthday.'
  and pg_temp.last_call()->0->>'channelId' = 'giftlist_silent' and not (pg_temp.last_call()->0 ? 'sound'), 'claim wording, silent');
delete from public.claims;
select pg_temp.check(pg_temp.last_call()->0->>'body' = '"Espresso Grinder" on Birthday is available again.', 'unclaim tells other givers');
insert into public.claims values ('33333333-0000-0000-0000-000000000001', '22222222-0000-0000-0000-000000000001',
  'c0000000-0000-0000-0000-000000000003', 'a0000000-0000-0000-0000-000000000001');
select pg_temp.calls() as before \gset
delete from public.items where id = '33333333-0000-0000-0000-000000000001';
select pg_temp.check(pg_temp.calls() = :before, 'deleting a claimed item sends no "available again"');

-- Preferences --------------------------------------------------------------------
update public.profiles set notification_preferences = '{"events":{"new_message":{"enabled":false}}}' where id = 'b0000000-0000-0000-0000-000000000002';
update public.profiles set notification_preferences = '{"globalEnabled":false}' where id = 'c0000000-0000-0000-0000-000000000003';
select pg_temp.calls() as before \gset
insert into public.messages (conversation_id, sender_id, content) values ('11111111-0000-0000-0000-000000000001', 'a0000000-0000-0000-0000-000000000001', 'hello?');
select pg_temp.check(pg_temp.calls() = :before, 'messages respect per-event and global switches');
update public.profiles set notification_preferences = '{"globalEnabled":"yes","events":{"new_message":{"enabled":"no"}}}' where id in ('b0000000-0000-0000-0000-000000000002', 'c0000000-0000-0000-0000-000000000003');
insert into public.messages (conversation_id, sender_id, content) values ('11111111-0000-0000-0000-000000000001', 'a0000000-0000-0000-0000-000000000001', 'hello again');
select pg_temp.check(pg_temp.calls() = :before + 1, 'non-boolean preference values fall back to defaults');

-- Mutes (012) ----------------------------------------------------------------------
update public.profiles set notification_preferences = '{"mutedConversationIds":["11111111-0000-0000-0000-000000000001"]}' where id = 'b0000000-0000-0000-0000-000000000002';
update public.profiles set notification_preferences = '{"mutedListIds":["22222222-0000-0000-0000-000000000001"]}' where id = 'c0000000-0000-0000-0000-000000000003';
insert into public.messages (conversation_id, sender_id, content) values ('11111111-0000-0000-0000-000000000001', 'a0000000-0000-0000-0000-000000000001', 'muted?');
select pg_temp.check(pg_temp.recipients(pg_temp.last_call()) = 'ExpoPushToken[cara-tablet],ExponentPushToken[cara]',
  'a muted chat skips only the person who muted it');
insert into public.items (list_id, owner_id, name) values ('22222222-0000-0000-0000-000000000001', 'a0000000-0000-0000-0000-000000000001', 'Scarf');
select pg_temp.check(pg_temp.recipients(pg_temp.last_call()) = 'ExponentPushToken[bob]',
  'a muted list skips only the person who muted it');
update public.profiles set notification_preferences = '{"mutedListIds":"not a list"}' where id = 'c0000000-0000-0000-0000-000000000003';
insert into public.items (list_id, owner_id, name) values ('22222222-0000-0000-0000-000000000001', 'a0000000-0000-0000-0000-000000000001', 'Mittens');
select pg_temp.check(pg_temp.recipients(pg_temp.last_call()) = 'ExpoPushToken[cara-tablet],ExponentPushToken[bob],ExponentPushToken[cara]',
  'a malformed mute list mutes nothing');
update public.profiles set notification_preferences = null where id in ('b0000000-0000-0000-0000-000000000002', 'c0000000-0000-0000-0000-000000000003');
set role authenticated;
set test.uid = 'd0000000-0000-0000-0000-000000000004';
select public.unregister_my_push_tokens();
reset role;
select pg_temp.check(exists (select 1 from public.push_tokens where token = 'ExponentPushToken[cara]'), 'removing all your devices leaves other people''s');

-- Failures never block the user's change -----------------------------------------
set test.fail_http = 'on';
insert into public.messages (conversation_id, sender_id, content) values ('11111111-0000-0000-0000-000000000001', 'a0000000-0000-0000-0000-000000000001', 'still sends');
reset test.fail_http;
select pg_temp.check((select count(*) from public.messages where content = 'still sends') = 1, 'a push failure does not block sending a message');

-- Dead tokens are pruned ----------------------------------------------------------
select id as last_id, body from net.calls order by id desc limit 1 \gset
insert into net._http_response (id, status_code, content)
select :last_id, 200, jsonb_build_object('data', (
  select jsonb_agg(case when m->>'to' = 'ExponentPushToken[cara]'
    then '{"status":"error","details":{"error":"DeviceNotRegistered"}}'::jsonb
    else '{"status":"ok","id":"x"}'::jsonb end order by ord)
  from jsonb_array_elements(:'body'::jsonb) with ordinality as e(m, ord)))::text;
insert into net._http_response (id, status_code, content) select id, 200, 'not json' from net.calls where id < :last_id;
insert into public.messages (conversation_id, sender_id, content) values ('11111111-0000-0000-0000-000000000001', 'a0000000-0000-0000-0000-000000000001', 'after prune');
select pg_temp.check(not exists (select 1 from public.push_tokens where token = 'ExponentPushToken[cara]'), 'uninstalled device token is deleted');
select pg_temp.check(exists (select 1 from public.push_tokens where token = 'ExponentPushToken[bob]'), 'working tokens are kept');
select pg_temp.check(pg_temp.recipients(pg_temp.last_call()) = 'ExpoPushToken[cara-tablet],ExponentPushToken[bob]', 'next push skips the deleted token');
select pg_temp.check((select count(*) from public.push_sends) = 1, 'read requests are forgotten');

-- Token moves to whoever signs in on the device ------------------------------------
set role authenticated;
set test.uid = 'd0000000-0000-0000-0000-000000000004';
select public.register_push_token('ExponentPushToken[bob]', 'android');
select public.unregister_push_token('ExponentPushToken[alice]');
reset role;
select pg_temp.check((select user_id from public.push_tokens where token = 'ExponentPushToken[bob]') = 'd0000000-0000-0000-0000-000000000004', 'a token moves to the new account on that device');
select pg_temp.check(exists (select 1 from public.push_tokens where token = 'ExponentPushToken[alice]'), 'you cannot remove someone else''s token');
set role authenticated;
set test.uid = 'a0000000-0000-0000-0000-000000000001';
select public.unregister_push_token('ExponentPushToken[alice]');
reset role;
select pg_temp.check(not exists (select 1 from public.push_tokens where token = 'ExponentPushToken[alice]'), 'signing out removes your token');

-- Big lists are split into requests of 100 -------------------------------------------
insert into auth.users select ('e0000000-0000-0000-0000-' || lpad(g::text, 12, '0'))::uuid from generate_series(1, 120) g;
insert into public.push_tokens (token, user_id)
  select 'ExponentPushToken[bulk' || g || ']', ('e0000000-0000-0000-0000-' || lpad(g::text, 12, '0'))::uuid from generate_series(1, 120) g;
insert into public.list_members select '22222222-0000-0000-0000-000000000001', ('e0000000-0000-0000-0000-' || lpad(g::text, 12, '0'))::uuid, 'member' from generate_series(1, 120) g;
select pg_temp.calls() as before \gset
insert into public.items (list_id, owner_id, name) values ('22222222-0000-0000-0000-000000000001', 'a0000000-0000-0000-0000-000000000001', 'Board game');
select pg_temp.check(pg_temp.calls() = :before + 2, 'two requests for 120+ devices');
select pg_temp.check((select max(jsonb_array_length(body)) from net.calls where id > :before) = 100, 'no request holds more than 100 messages');

\echo ALL PUSH TESTS PASSED
