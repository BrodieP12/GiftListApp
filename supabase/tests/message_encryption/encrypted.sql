-- After the switch-on.
\ir helpers.sql
select pg_temp.check((select count(*) = 2 and bool_and(content_encrypted is not null and content = 'Update GiftList to read this message.')
  from public.messages), 'messages already sent are encrypted');

select pg_temp.as_user('b0000000-0000-0000-0000-000000000002');
set role authenticated;
select pg_temp.check(pg_temp.texts() = array['It is a surprise', E'Lunch at the café? 🎁\nSaturday'], 'they read the same as before');
reset role;

-- A new message, sent the way the app sends it.
delete from net.calls;
grant insert on public.messages to authenticated;
select pg_temp.as_user('a0000000-0000-0000-0000-000000000001');
set role authenticated;
insert into public.messages (conversation_id, sender_id, content, content_encrypted) values
 ('c1000000-0000-0000-0000-000000000001', 'a0000000-0000-0000-0000-000000000001', 'After the switch', '\x00');
select pg_temp.check(pg_temp.texts(true) = array['After the switch'], 'a new message reads back, and the sender can''t supply their own encrypted text');
reset role;
select pg_temp.check((select content = 'Update GiftList to read this message.' and position('After the switch'::bytea in content_encrypted) = 0
  from public.messages order by created_at desc limit 1), 'its text isn''t in the table');
select pg_temp.check((select count(*) from net.calls where body::text like '%After the switch%') = 1, 'the push still shows the text');
select pg_temp.check((select count(distinct content_encrypted) from (
  select extensions.pgp_sym_encrypt('same', public.message_key(), 'cipher-algo=aes256, s2k-mode=1, compress-algo=0') as content_encrypted
  from generate_series(1, 3)) s) = 3, 'the same text never encrypts to the same bytes');

-- Length limits still hold.
select pg_temp.fails($$insert into public.messages (conversation_id, sender_id, content) values
  ('c1000000-0000-0000-0000-000000000001', 'a0000000-0000-0000-0000-000000000001', '  ')$$, '1 to 2000', 'an empty message is refused');
select pg_temp.fails($$insert into public.messages (conversation_id, sender_id, content) values
  ('c1000000-0000-0000-0000-000000000001', 'a0000000-0000-0000-0000-000000000001', repeat('x', 2001))$$, '1 to 2000', 'a message that''s too long is refused');

-- Who can't read them.
select pg_temp.as_user('c0000000-0000-0000-0000-000000000003');
set role authenticated;
select pg_temp.check(pg_temp.texts() is null, 'someone outside the chat reads nothing');
select pg_temp.fails('select public.message_key()', 'permission denied', 'signed-in people can''t get the key');
select pg_temp.fails($$select public.message_text(null, null, 'x')$$, 'permission denied', 'or call the decrypting function');
reset role;
set role service_role;
select pg_temp.fails('select public.message_key()', 'permission denied', 'nor can the service role, through the API');
select pg_temp.fails($$select public.read_messages(array['c1000000-0000-0000-0000-000000000001']::uuid[])$$, 'permission denied', 'which can''t read chats either');
reset role;
set role anon;
select pg_temp.fails($$select public.read_messages(array['c1000000-0000-0000-0000-000000000001']::uuid[])$$, 'permission denied', 'signed-out people can''t read chats');
reset role;

-- Without the right key.
set client_min_messages = error;
begin;
update vault.secrets set secret = 'wrong' where name = 'messages_key';
select pg_temp.as_user('b0000000-0000-0000-0000-000000000002');
do $$ begin
  if not (select bool_and(content = 'This message can’t be shown right now.') and count(*) = 3
    from public.read_messages(array['c1000000-0000-0000-0000-000000000001']::uuid[])) then
    raise exception 'FAILED: the wrong key';
  end if;
end $$;
rollback;
begin;
delete from vault.secrets where name = 'messages_key';
select pg_temp.fails($$insert into public.messages (conversation_id, sender_id, content) values
  ('c1000000-0000-0000-0000-000000000001', 'a0000000-0000-0000-0000-000000000001', 'hi')$$, 'can’t be sent', 'with no key, messages are refused, not stored readable');
rollback;
set client_min_messages = notice;
select pg_temp.fails($$update public.messages set content_encrypted = null, content = 'hi'$$, 'messages_encrypted', 'the table refuses a readable message');
