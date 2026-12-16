-- App-update push tests (migration 021). Run with run.sh; each check prints "ok: …".
\set ON_ERROR_STOP on
set client_min_messages = warning;

create function pg_temp.check(ok boolean, what text) returns void language plpgsql as $$
begin
  if not coalesce(ok, false) then raise exception 'FAILED: %', what; end if;
  raise notice 'ok: %', what;
end $$;
create function pg_temp.last_call() returns jsonb language sql as $$
  select body from net.calls order by id desc limit 1 $$;
create function pg_temp.calls() returns bigint language sql as $$ select count(*) from net.calls $$;
create function pg_temp.recipients(b jsonb) returns text language sql as $$
  select string_agg(m->>'to', ',' order by m->>'to') from jsonb_array_elements(b) m $$;
set client_min_messages = notice;

-- Versions -------------------------------------------------------------------
select pg_temp.check(public.push_version_parts('1.0.21') = '{1,0,21,0}', 'versions are read');
select pg_temp.check(public.push_version_parts('v1.0') = public.push_version_parts('1.0.0'), 'a leading v and missing parts are ignored');
select pg_temp.check(public.push_version_parts('1.0.9') < public.push_version_parts('1.0.10'), 'versions compare by number, not text');
select pg_temp.check(public.push_version_parts('1.0.x') is null and public.push_version_parts(null) is null, 'non-versions are null');

-- People: Ann (old build), Ben (current), Cal (current, turned app updates
-- off), Dee (current, turned all notifications off), Eve (build that doesn't
-- send a version), Fay (iPhone).
insert into auth.users values
 ('a0000000-0000-0000-0000-000000000001'), ('b0000000-0000-0000-0000-000000000002'),
 ('c0000000-0000-0000-0000-000000000003'), ('d0000000-0000-0000-0000-000000000004'),
 ('e0000000-0000-0000-0000-000000000005'), ('f0000000-0000-0000-0000-000000000006');
insert into public.profiles (id, display_name, notification_preferences) values
 ('a0000000-0000-0000-0000-000000000001', 'ann', null),
 ('b0000000-0000-0000-0000-000000000002', 'ben', '{}'),
 ('c0000000-0000-0000-0000-000000000003', 'cal', '{"events": {"app_update": {"enabled": false}}}'),
 ('d0000000-0000-0000-0000-000000000004', 'dee', '{"globalEnabled": false}'),
 ('e0000000-0000-0000-0000-000000000005', 'eve', null),
 ('f0000000-0000-0000-0000-000000000006', 'fay', null);
insert into public.app_config (key, value) values
 ('app_version', '{"latest_version": "1.0.20", "minimum_version": "1.0.0"}');

-- Registering ----------------------------------------------------------------
set role authenticated;
set test.uid = 'a0000000-0000-0000-0000-000000000001';
select public.register_push_token('ExponentPushToken[ann]', 'android', '1.0.19');
set test.uid = 'b0000000-0000-0000-0000-000000000002';
select public.register_push_token('ExponentPushToken[ben]', 'android', '1.0.20');
set test.uid = 'c0000000-0000-0000-0000-000000000003';
select public.register_push_token('ExponentPushToken[cal]', 'android', '1.0.20');
set test.uid = 'd0000000-0000-0000-0000-000000000004';
select public.register_push_token('ExponentPushToken[dee]', 'android', '1.0.20');
set test.uid = 'e0000000-0000-0000-0000-000000000005';
select public.register_push_token('ExponentPushToken[eve]', 'android');
set test.uid = 'f0000000-0000-0000-0000-000000000006';
select public.register_push_token('ExponentPushToken[fay]', 'ios', '1.0.19');

do $$ begin
  begin
    perform public.send_app_update_push('ota', '1.0.20', 'spam', 'spam');
    raise exception 'FAILED: users can call send_app_update_push';
  exception when insufficient_privilege then null; end;
  raise notice 'ok: users cannot send update pushes';
end $$;
reset role;

select pg_temp.check((select app_version from public.push_tokens where token = 'ExponentPushToken[ann]') = '1.0.19', 'the version is saved with the token');
select pg_temp.check((select app_version from public.push_tokens where token = 'ExponentPushToken[eve]') is null, 'two-argument calls from older builds still register');

set role authenticated;
set test.uid = 'e0000000-0000-0000-0000-000000000005';
select public.register_push_token('ExponentPushToken[eve]', 'android', 'v1.0.18');
set test.uid = 'a0000000-0000-0000-0000-000000000001';
select public.register_push_token('ExponentPushToken[spare]', 'android', 'not a version');
reset role;
select pg_temp.check((select app_version from public.push_tokens where token = 'ExponentPushToken[eve]') = '1.0.18', 'the version updates on the next launch, without the v');
select pg_temp.check((select app_version from public.push_tokens where token = 'ExponentPushToken[spare]') is null, 'an unreadable version is saved as unknown');
delete from public.push_tokens where token = 'ExponentPushToken[spare]';
set role authenticated;
set test.uid = 'e0000000-0000-0000-0000-000000000005';
select public.register_push_token('ExponentPushToken[eve]', 'android');
reset role;
select pg_temp.check((select app_version from public.push_tokens where token = 'ExponentPushToken[eve]') is null, 'an older build on that phone clears the version again');

-- Play release: raising latest_version ---------------------------------------
select pg_temp.calls() as before \gset
update public.app_config set value = value || '{"latest_version": "1.0.21"}' where key = 'app_version';
select pg_temp.check(pg_temp.calls() = :before + 1, 'raising latest_version sends one request');
select pg_temp.check(pg_temp.recipients(pg_temp.last_call()) = 'ExponentPushToken[ann],ExponentPushToken[ben]',
  'it reaches Android phones on older versions with app updates on');
select pg_temp.check(pg_temp.last_call()->0->>'title' = 'GiftList 1.0.21 is out', 'store push title');
select pg_temp.check(pg_temp.last_call()->0->'data' = '{"eventType": "app_update", "updateKind": "store", "version": "1.0.21", "notificationKind": "standard", "source": "push"}',
  'store push data tells the app what to open');
select pg_temp.check(pg_temp.last_call()->0->>'channelId' = 'giftlist_standard', 'store push uses the standard channel');

select pg_temp.calls() as before \gset
update public.app_config set value = value || '{"minimum_version": "1.0.5", "release_notes": "x"}' where key = 'app_version';
update public.app_config set value = value || '{"latest_version": "1.0.21"}' where key = 'app_version';
update public.app_config set value = value || '{"latest_version": "1.0.19"}' where key = 'app_version';
update public.app_config set value = value || '{"latest_version": "soon"}' where key = 'app_version';
insert into public.app_config (key, value) values ('other', '{"latest_version": "5.0.0"}');
update public.app_config set value = '{"latest_version": "6.0.0"}' where key = 'other';
select pg_temp.check(pg_temp.calls() = :before, 'other edits, same or lower versions, non-versions and other keys send nothing');

update public.app_config set value = value || '{"latest_version": "1.0.21"}' where key = 'app_version';
select pg_temp.calls() as before \gset
update public.app_config set value = value || '{"latest_version": "1.0.22"}' where key = 'app_version';
select pg_temp.check(pg_temp.calls() = :before + 1, 'a higher version after a typo still sends');

set test.fail_http = 'on';
update public.app_config set value = value || '{"latest_version": "1.0.23"}' where key = 'app_version';
set test.fail_http = 'off';
select pg_temp.check((select value->>'latest_version' from public.app_config where key = 'app_version') = '1.0.23',
  'a failed send never blocks the version change');

-- OTA update -----------------------------------------------------------------
select pg_temp.calls() as before \gset
select pg_temp.check(public.send_app_update_push('ota', '1.0.20', 'GiftList update ready', 'Faster photo uploads.') = 1, 'OTA push reports how many phones it reached');
select pg_temp.check(pg_temp.recipients(pg_temp.last_call()) = 'ExponentPushToken[ben]', 'OTA push reaches only phones on that exact version');
select pg_temp.check(pg_temp.last_call()->0->>'body' = 'Faster photo uploads.' and pg_temp.last_call()->0->'data'->>'updateKind' = 'ota', 'OTA push body and kind');
select pg_temp.check(public.send_app_update_push('ota', '3.0.0', 'Title', 'Body') = 0 and pg_temp.calls() = :before + 1, 'no matching phones, no request');

do $$ begin
  begin
    perform public.send_app_update_push('beta', '1.0.20', 'Title', 'Body');
    raise exception 'FAILED: unknown kind accepted';
  exception when others then if sqlerrm not like '%kind must be%' then raise; end if; end;
  begin
    perform public.send_app_update_push('ota', 'latest', 'Title', 'Body');
    raise exception 'FAILED: bad version accepted';
  exception when others then if sqlerrm not like '%not a version%' then raise; end if; end;
  begin
    perform public.send_app_update_push('ota', '1.0.20', 'Title', '  ');
    raise exception 'FAILED: empty body accepted';
  exception when others then if sqlerrm not like '%required%' then raise; end if; end;
  raise notice 'ok: bad kinds, versions and empty text are refused';
end $$;

select public.send_app_update_push('ota', '1.0.20', repeat('t', 300), repeat('b', 300));
select pg_temp.check(length(pg_temp.last_call()->0->>'title') = 140 and length(pg_temp.last_call()->0->>'body') = 140, 'long text is clipped');

-- Big audiences are split into requests of 100 --------------------------------
insert into auth.users select ('90000000-0000-0000-0000-' || lpad(g::text, 12, '0'))::uuid from generate_series(1, 150) g;
insert into public.push_tokens (token, user_id, platform, app_version)
  select 'ExponentPushToken[bulk' || g || ']', ('90000000-0000-0000-0000-' || lpad(g::text, 12, '0'))::uuid, 'android', '1.0.20'
  from generate_series(1, 150) g;
select pg_temp.calls() as before \gset
select pg_temp.check(public.send_app_update_push('ota', '1.0.20', 'Title', 'Body') = 151, '151 phones on the version');
select pg_temp.check(pg_temp.calls() = :before + 2, 'two requests for 151 phones');
select pg_temp.check((select max(jsonb_array_length(body)) from net.calls where id > :before) = 100, 'no request holds more than 100 messages');
select pg_temp.check((select count(*) from public.push_sends) > 0, 'requests are tracked for dead-token cleanup');

\echo ALL UPDATE PUSH TESTS PASSED
