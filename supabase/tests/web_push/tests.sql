-- Web-push database tests (migration 034). Run with run.sh; each check prints "ok: …".
\set ON_ERROR_STOP on
set client_min_messages = warning;

-- Alice (list owner), Bob (giver, browser and phone), Cara (giver, browser only).
insert into auth.users values
 ('a0000000-0000-0000-0000-000000000001'), ('b0000000-0000-0000-0000-000000000002'),
 ('c0000000-0000-0000-0000-000000000003');
insert into public.profiles (id, display_name) values
 ('a0000000-0000-0000-0000-000000000001', 'alice'),
 ('b0000000-0000-0000-0000-000000000002', 'bob'),
 ('c0000000-0000-0000-0000-000000000003', 'cara');

create function pg_temp.check(ok boolean, what text) returns void language plpgsql as $$
begin
  if not coalesce(ok, false) then raise exception 'FAILED: %', what; end if;
  raise notice 'ok: %', what;
end $$;
create function pg_temp.pokes() returns bigint language sql as $$
  select count(*) from net.calls where url like '%/functions/v1/web-push' $$;
create function pg_temp.expo_calls() returns bigint language sql as $$
  select count(*) from net.calls where url like 'https://exp.host/%' $$;
create function pg_temp.queued(p_endpoint text) returns bigint language sql as $$
  select count(*) from public.web_push_queue where endpoint = p_endpoint $$;
set client_min_messages = notice;

-- A real-looking subscription's keys (base64url, 65 and 16 bytes).
\set p256dh 'BNcRdreALRFXTkOOUHK1EtK2wtaz5Ry4YfYCA_0QTpQtUbVlUls0VJXg7A8u-Ts1XbjhazAkj7I99e8QcYP7DkM'
\set auth 'tBHItJI5svbpez7KI4CCXg'
\set apple 'https://web.push.apple.com/QGuQyavXutnMH9Ah7aCeZbob'
\set chrome 'https://fcm.googleapis.com/fcm/send/cara:APA91b'

-- Registering ----------------------------------------------------------------------
set role authenticated;
set test.uid = 'b0000000-0000-0000-0000-000000000002';
select public.register_web_push(:'apple', :'p256dh', :'auth');
select public.register_push_token('ExponentPushToken[bob]', 'android');
set test.uid = 'c0000000-0000-0000-0000-000000000003';
select public.register_web_push(:'chrome', :'p256dh' || '=', :'auth' || '==');

do $$
declare
  bad text[][] := array[
    array['http://web.push.apple.com/x', 'plain http'],
    array['https://evil.example/x', 'another host'],
    array['https://web.push.apple.com.evil.example/x', 'a look-alike host'],
    array['https://web.push.apple.com:444/x', 'a port'],
    array['https://web.push.apple.com/x y', 'a space'],
    array['https://web.push.apple.com/' || repeat('a', 1100), 'a huge endpoint']
  ];
begin
  for i in 1 .. array_length(bad, 1) loop
    begin
      perform public.register_web_push(bad[i][1], 'BNcRdreALRFXTkOOUHK1EtK2wtaz5Ry4YfYCA_0QTpQtUbVlUls0VJXg7A8u-Ts1XbjhazAkj7I99e8QcYP7DkM', 'tBHItJI5svbpez7KI4CCXg');
      raise exception 'FAILED: accepted %', bad[i][2];
    exception when others then
      if sqlerrm not like '%Invalid push subscription%' then raise; end if;
    end;
  end loop;
  begin
    perform public.register_web_push('https://web.push.apple.com/ok', 'short', 'tBHItJI5svbpez7KI4CCXg');
    raise exception 'FAILED: accepted a bad key';
  exception when others then
    if sqlerrm not like '%keys%' then raise; end if;
  end;
  raise notice 'ok: only the browsers'' push services and well-formed keys are accepted';
end $$;

do $$ begin
  begin
    perform 1 from public.web_push_subscriptions;
    raise exception 'FAILED: users can read subscriptions';
  exception when insufficient_privilege then null; end;
  begin
    perform 1 from public.web_push_queue;
    raise exception 'FAILED: users can read the queue';
  exception when insufficient_privilege then null; end;
  begin
    perform public.web_push_vapid_keys();
    raise exception 'FAILED: users can read the signing keys';
  exception when insufficient_privilege then null; end;
  begin
    perform public.web_push_save_vapid_keys('x', 'y');
    raise exception 'FAILED: users can replace the signing keys';
  exception when insufficient_privilege then null; end;
  begin
    perform * from public.web_push_take(10);
    raise exception 'FAILED: users can take queued messages';
  exception when insufficient_privilege then null; end;
  begin
    perform public.web_push_forget(array['x']);
    raise exception 'FAILED: users can forget subscriptions';
  exception when insufficient_privilege then null; end;
  begin
    perform public.poke_web_push();
    raise exception 'FAILED: users can call the function';
  exception when insufficient_privilege then null; end;
  raise notice 'ok: users can only register and remove their own browsers';
end $$;

set test.uid = '';
do $$ begin
  begin
    perform public.register_web_push('https://web.push.apple.com/anon', 'BNcRdreALRFXTkOOUHK1EtK2wtaz5Ry4YfYCA_0QTpQtUbVlUls0VJXg7A8u-Ts1XbjhazAkj7I99e8QcYP7DkM', 'tBHItJI5svbpez7KI4CCXg');
    raise exception 'FAILED: signed-out registration accepted';
  exception when others then
    if sqlerrm not like '%Not signed in%' then raise; end if;
  end;
  raise notice 'ok: signed-out browsers cannot register';
end $$;
reset role;

select pg_temp.check((select p256dh !~ '=' and auth !~ '=' from public.web_push_subscriptions where endpoint = :'chrome'), 'padding is stripped from keys');

-- Without project_url and cron_secret, messages wait in the queue -------------------
select public.send_push(array['b0000000-0000-0000-0000-000000000002'::uuid], 'new_message', 'Message from alice', 'hi', '{"eventType":"new_message","conversationId":"c1"}');
select pg_temp.check(pg_temp.queued(:'apple') = 1 and pg_temp.pokes() = 0, 'without Vault settings the message is queued, not sent');
select pg_temp.check(pg_temp.expo_calls() = 1, 'the phone push still goes out');

insert into vault.secrets (name, secret) values ('project_url', 'https://proj.supabase.co/'), ('cron_secret', 'a-long-enough-cron-secret');

-- Who gets what ---------------------------------------------------------------------
select public.send_push(array['b0000000-0000-0000-0000-000000000002'::uuid, 'c0000000-0000-0000-0000-000000000003'::uuid],
  'new_message', 'Message from alice', 'see you', '{"eventType":"new_message","conversationId":"c1"}');
select pg_temp.check(pg_temp.queued(:'apple') = 2 and pg_temp.queued(:'chrome') = 1, 'one message per browser');
select pg_temp.check(pg_temp.pokes() = 1, 'one call to the web-push function per notification');
select pg_temp.check((select url = 'https://proj.supabase.co/functions/v1/web-push' and headers->>'x-cron-secret' = 'a-long-enough-cron-secret'
                      from net.calls where url like '%web-push' order by id desc limit 1), 'the call goes to project_url with the scheduler''s secret');
select pg_temp.check((select message = '{"title":"Message from alice","body":"see you","data":{"eventType":"new_message","conversationId":"c1","notificationKind":"urgent","source":"push"}}'::jsonb
                        and urgency = 'high'
                      from public.web_push_queue where endpoint = :'chrome'), 'same wording and data as the phone push; messages are urgent');

select public.send_push(array['c0000000-0000-0000-0000-000000000003'::uuid], 'item_claimed', 'Gift claimed', 'x', '{"eventType":"item_claimed"}');
select pg_temp.check(pg_temp.queued(:'chrome') = 1, 'claims stay off unless switched on, as on phones');
update public.profiles set notification_preferences = '{"events":{"item_claimed":{"enabled":true}}}' where id = 'c0000000-0000-0000-0000-000000000003';
select public.send_push(array['c0000000-0000-0000-0000-000000000003'::uuid], 'item_claimed', 'Gift claimed', 'x', '{"eventType":"item_claimed"}');
select pg_temp.check((select urgency from public.web_push_queue where endpoint = :'chrome' order by id desc limit 1) = 'low', 'switched on, a claim is sent quietly (low urgency)');

update public.profiles set notification_preferences = '{"globalEnabled":false}' where id = 'c0000000-0000-0000-0000-000000000003';
update public.profiles set notification_preferences = '{"mutedConversationIds":["c1"]}' where id = 'b0000000-0000-0000-0000-000000000002';
select pg_temp.pokes() as before \gset
select public.send_push(array['b0000000-0000-0000-0000-000000000002'::uuid, 'c0000000-0000-0000-0000-000000000003'::uuid],
  'new_message', 'Message from alice', 'muted?', '{"eventType":"new_message","conversationId":"c1"}');
select pg_temp.check(not exists (select 1 from public.web_push_queue where message->>'body' = 'muted?') and pg_temp.pokes() = :before,
  'switches and mutes apply to browsers, and nothing to send means no call');
update public.profiles set notification_preferences = null;

-- Phones only: no queue, no call -----------------------------------------------------
insert into auth.users values ('d0000000-0000-0000-0000-000000000004');
insert into public.push_tokens (token, user_id) values ('ExponentPushToken[dan]', 'd0000000-0000-0000-0000-000000000004');
select pg_temp.pokes() as before \gset
select public.send_push(array['d0000000-0000-0000-0000-000000000004'::uuid], 'new_message', 't', 'b', '{}');
select pg_temp.check(pg_temp.pokes() = :before, 'phone-only people cause no web-push call');

-- Browsers only: no empty Expo request -------------------------------------------------
select pg_temp.expo_calls() as before \gset
select public.send_push(array['c0000000-0000-0000-0000-000000000003'::uuid], 'new_message', 't', 'b', '{}');
select pg_temp.check(pg_temp.expo_calls() = :before, 'browser-only people cause no Expo request');

-- A failure in the web part never stops the phone part or the caller ----------------
select pg_temp.expo_calls() as before \gset
alter table public.web_push_queue add constraint test_break check (urgency = 'nope') not valid;
select public.send_push(array['b0000000-0000-0000-0000-000000000002'::uuid], 'new_message', 't', 'still works', '{}');
alter table public.web_push_queue drop constraint test_break;
select pg_temp.check(pg_temp.expo_calls() = :before + 1, 'a web-push failure leaves the phone push alone');

-- The function's side: taking and forgetting -----------------------------------------
select count(*) as queued_total from public.web_push_queue \gset
set role service_role;
create temp table taken as select * from public.web_push_take(2);
reset role;
select pg_temp.check((select count(*) from taken) = 2 and (select count(*) from public.web_push_queue) = :queued_total - 2, 'take removes what it returns, in order');
select pg_temp.check((select bool_and(p256dh is not null and auth is not null) from taken), 'take includes the keys to encrypt with');
set role service_role;
select public.web_push_forget(array[:'apple']);
reset role;
select pg_temp.check(not exists (select 1 from public.web_push_subscriptions where endpoint = :'apple') and pg_temp.queued(:'apple') = 0,
  'a subscription the push service calls gone is deleted with its queued messages');

update public.web_push_queue set created_at = now() - interval '2 days';
select public.send_push(array['c0000000-0000-0000-0000-000000000003'::uuid], 'new_message', 'fresh', 'b', '{}');
select pg_temp.check((select count(*) from public.web_push_queue) = 1, 'messages older than a day are dropped');

-- Signing keys ----------------------------------------------------------------------------
set role service_role;
select pg_temp.check(public.web_push_vapid_keys() is null, 'no keys until the function makes them');
select public.web_push_save_vapid_keys('BEl62iUYgUivxIkv69yViEuiBIa-Ib9-SkvMeAtA3LFgDzkrxZJjSgSnfckjBJuBkr3qBUYIHBQFLXYp5Nksh8U', '{"kty":"EC"}') as first \gset
select public.web_push_save_vapid_keys('BXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXX', '{"kty":"other"}') as second \gset
reset role;
select pg_temp.check((:'first'::jsonb)->>'publicKey' like 'BEl62%' and :'first' = :'second', 'the first key pair saved is kept; a second attempt gets the first');
select pg_temp.check((select count(*) from vault.secrets where name like 'web_push_vapid_%') = 2, 'keys are stored in Vault');

-- Signing out --------------------------------------------------------------------------------
set role authenticated;
set test.uid = 'b0000000-0000-0000-0000-000000000002';
select public.unregister_web_push(:'chrome');
reset role;
select pg_temp.check(exists (select 1 from public.web_push_subscriptions where endpoint = :'chrome'), 'you cannot remove someone else''s browser');

set role authenticated;
set test.uid = 'c0000000-0000-0000-0000-000000000003';
select public.unregister_web_push(:'chrome');
reset role;
select pg_temp.check(not exists (select 1 from public.web_push_subscriptions where endpoint = :'chrome'), 'signing out removes your browser');

set role authenticated;
set test.uid = 'b0000000-0000-0000-0000-000000000002';
select public.register_web_push('https://web.push.apple.com/bob2', :'p256dh', :'auth');
select public.unregister_my_push_tokens();
reset role;
select pg_temp.check(not exists (select 1 from public.web_push_subscriptions where user_id = 'b0000000-0000-0000-0000-000000000002')
                     and not exists (select 1 from public.push_tokens where user_id = 'b0000000-0000-0000-0000-000000000002'),
  'turning notifications off removes phones and browsers');

-- At most 20 browsers each ---------------------------------------------------------------------
set role authenticated;
set test.uid = 'a0000000-0000-0000-0000-000000000001';
select public.register_web_push('https://fcm.googleapis.com/fcm/send/a' || g, :'p256dh', :'auth') from generate_series(1, 25) g;
reset role;
select pg_temp.check((select count(*) from public.web_push_subscriptions where user_id = 'a0000000-0000-0000-0000-000000000001') = 20, 'only 20 browsers are kept');
select pg_temp.check(not exists (select 1 from public.web_push_subscriptions where endpoint ~ '/a[1-5]$')
                     and exists (select 1 from public.web_push_subscriptions where endpoint ~ '/a25$'), 'the oldest five are the ones removed');

-- Subscription moves to whoever signs in on that browser ------------------------------------
select public.send_push(array['a0000000-0000-0000-0000-000000000001'::uuid], 'new_message', 'For alice only', 'b', '{}');
select pg_temp.check(pg_temp.queued('https://fcm.googleapis.com/fcm/send/a25') = 1, 'queued for alice');
set role authenticated;
set test.uid = 'c0000000-0000-0000-0000-000000000003';
select public.register_web_push('https://fcm.googleapis.com/fcm/send/a25', :'p256dh', :'auth');
reset role;
select pg_temp.check(pg_temp.queued('https://fcm.googleapis.com/fcm/send/a25') = 0, 'the previous account''s queued messages are dropped');
select pg_temp.check((select user_id from public.web_push_subscriptions where endpoint = 'https://fcm.googleapis.com/fcm/send/a25') = 'c0000000-0000-0000-0000-000000000003',
  'a browser moves to the account that signs in on it');

\echo ALL WEB PUSH TESTS PASSED
