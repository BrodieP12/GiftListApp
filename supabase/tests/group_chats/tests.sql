-- Group chat database tests (migration 025). Run with run.sh; each check
-- prints "ok: …".
\set ON_ERROR_STOP on
set client_min_messages = warning;

-- Alice owns a list that Bob and Carol give from. Bob is friends with Alice
-- and Carol; Carol and Alice aren't friends; Dan only asked Bob.
insert into auth.users values
 ('a0000000-0000-0000-0000-000000000001'), ('b0000000-0000-0000-0000-000000000002'),
 ('c0000000-0000-0000-0000-000000000003'), ('d0000000-0000-0000-0000-000000000004');
insert into public.profiles (id, display_name, given_name) values
 ('a0000000-0000-0000-0000-000000000001', 'alice', 'Alice'),
 ('b0000000-0000-0000-0000-000000000002', 'bob', 'Bob'),
 ('c0000000-0000-0000-0000-000000000003', 'carol', 'Carol'),
 ('d0000000-0000-0000-0000-000000000004', 'dan', 'Dan');
insert into public.friends (requester_id, addressee_id, status) values
 ('b0000000-0000-0000-0000-000000000002', 'a0000000-0000-0000-0000-000000000001', 'accepted'),
 ('c0000000-0000-0000-0000-000000000003', 'b0000000-0000-0000-0000-000000000002', 'accepted'),
 ('d0000000-0000-0000-0000-000000000004', 'b0000000-0000-0000-0000-000000000002', 'pending');
insert into public.lists (id, owner_id, title) values
 ('11111111-0000-0000-0000-000000000001', 'a0000000-0000-0000-0000-000000000001', 'Alice''s 30th');
insert into public.list_members (list_id, user_id, role) values
 ('11111111-0000-0000-0000-000000000001', 'a0000000-0000-0000-0000-000000000001', 'owner'),
 ('11111111-0000-0000-0000-000000000001', 'b0000000-0000-0000-0000-000000000002', 'member'),
 ('11111111-0000-0000-0000-000000000001', 'c0000000-0000-0000-0000-000000000003', 'member');
insert into public.items (id, list_id, owner_id, name, price, image_uri) values
 ('22222222-0000-0000-0000-000000000001', '11111111-0000-0000-0000-000000000001',
  'a0000000-0000-0000-0000-000000000001', 'Espresso machine', 279, 'https://img.example.com/e.jpg');
insert into public.claims (item_id, list_id, claimed_by, list_owner_id) values
 ('22222222-0000-0000-0000-000000000001', '11111111-0000-0000-0000-000000000001',
  'b0000000-0000-0000-0000-000000000002', 'a0000000-0000-0000-0000-000000000001');
insert into public.push_tokens (token, user_id, platform) values
 ('ExponentPushToken[alice]', 'a0000000-0000-0000-0000-000000000001', 'android'),
 ('ExponentPushToken[bob]', 'b0000000-0000-0000-0000-000000000002', 'android'),
 ('ExponentPushToken[carol]', 'c0000000-0000-0000-0000-000000000003', 'android');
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
create function pg_temp.as_user(p uuid) returns void language sql as $$
  select set_config('test.uid', p::text, false)
$$;
create function pg_temp.members(p_conv uuid) returns uuid[] language sql as $$
  select array_agg(user_id order by user_id) from public.conversation_participants where conversation_id = p_conv
$$;
create temp table ids (name text primary key, id uuid);
grant all on ids to authenticated;
set client_min_messages = notice;

-- Group chats ------------------------------------------------------------------------
set role authenticated;
select pg_temp.as_user('b0000000-0000-0000-0000-000000000002');
insert into ids select 'group', public.create_group_chat('  Gift crew ',
  array['c0000000-0000-0000-0000-000000000003', 'a0000000-0000-0000-0000-000000000001',
        'c0000000-0000-0000-0000-000000000003']::uuid[]);
reset role;
select pg_temp.check(
  pg_temp.members((select id from ids where name = 'group')) = array[
    'a0000000-0000-0000-0000-000000000001', 'b0000000-0000-0000-0000-000000000002',
    'c0000000-0000-0000-0000-000000000003']::uuid[]
  and (select title = 'Gift crew' and kind = 'group' from public.conversations where id = (select id from ids where name = 'group')),
  'a group chat holds its maker and the friends they added, once each');

set role authenticated;
select pg_temp.fails($$select public.create_group_chat('Mates', array['d0000000-0000-0000-0000-000000000004']::uuid[])$$,
  'only add your friends', 'only friends can be added (a pending request is not enough)');
select pg_temp.fails($$select public.create_group_chat('Just me', array[]::uuid[])$$,
  'at least one friend', 'a group needs someone else in it');
select pg_temp.fails($$select public.create_group_chat('   ', array['c0000000-0000-0000-0000-000000000003']::uuid[])$$,
  'name', 'a group needs a name');

select pg_temp.as_user('c0000000-0000-0000-0000-000000000003');
select pg_temp.check(public.can_message((select id from ids where name = 'group')),
  'everyone in a group can talk, friends or not');
select pg_temp.fails($$select public.add_chat_members((select id from ids where name = 'group'), array['d0000000-0000-0000-0000-000000000004']::uuid[])$$,
  'only add your friends', 'people can only add their own friends');
select public.rename_chat((select id from ids where name = 'group'), 'Crew');

select pg_temp.as_user('d0000000-0000-0000-0000-000000000004');
select pg_temp.check(not public.can_message((select id from ids where name = 'group')),
  'outsiders cannot post in a group');
select pg_temp.fails($$select public.rename_chat((select id from ids where name = 'group'), 'Mine now')$$,
  'Not a group you are in', 'outsiders cannot rename a group');
select pg_temp.check(
  (select count(*) = 0 from public.chat_member_counts(array[(select id from ids where name = 'group')])),
  'outsiders cannot count who is in a group');

select pg_temp.as_user('b0000000-0000-0000-0000-000000000002');
select pg_temp.check(
  (select member_count = 3 from public.chat_member_counts(array[(select id from ids where name = 'group')])),
  'members can count who is in their group');
insert into ids select 'direct', public.create_conversation('c0000000-0000-0000-0000-000000000003');
reset role;
select pg_temp.check(
  (select id from ids where name = 'direct') <> (select id from ids where name = 'group')
  and (select kind from public.conversations where id = (select id from ids where name = 'direct')) = 'direct',
  'two friends in a group still get their own direct chat');
select pg_temp.check((select title from public.conversations where id = (select id from ids where name = 'group')) = 'Crew',
  'anyone in a group can rename it');

set role authenticated;
select pg_temp.fails($$select public.leave_chat((select id from ids where name = 'direct'))$$,
  'Only group chats', 'direct chats cannot be left');

-- Givers' chats -----------------------------------------------------------------------
select pg_temp.as_user('b0000000-0000-0000-0000-000000000002');
insert into ids select 'list', public.open_list_chat('11111111-0000-0000-0000-000000000001');
select pg_temp.as_user('c0000000-0000-0000-0000-000000000003');
select pg_temp.check(public.open_list_chat('11111111-0000-0000-0000-000000000001') = (select id from ids where name = 'list'),
  'a list has one givers'' chat, which each giver joins');
select pg_temp.as_user('a0000000-0000-0000-0000-000000000001');
select pg_temp.fails($$select public.open_list_chat('11111111-0000-0000-0000-000000000001')$$,
  'Only people giving', 'the list''s owner cannot open its givers'' chat');
select pg_temp.check(not public.can_message((select id from ids where name = 'list')),
  'the owner cannot post in it');
select pg_temp.as_user('d0000000-0000-0000-0000-000000000004');
select pg_temp.fails($$select public.open_list_chat('11111111-0000-0000-0000-000000000001')$$,
  'Only people giving', 'people not on the list cannot join it');
select pg_temp.fails($$select public.add_chat_members((select id from ids where name = 'list'), array['b0000000-0000-0000-0000-000000000002']::uuid[])$$,
  'Not a group you are in', 'nobody can add people to a givers'' chat');
reset role;

select pg_temp.fails(
  $$insert into public.conversation_participants (conversation_id, user_id) values ((select id from ids where name = 'list'), 'a0000000-0000-0000-0000-000000000001')$$,
  'Only people giving', 'the owner can never be put in it, however they are added');

-- Messages and pushes in a givers' chat.
insert into public.messages (conversation_id, sender_id, content)
values ((select id from ids where name = 'list'), 'c0000000-0000-0000-0000-000000000003', 'Shall we split the espresso machine?');
select pg_temp.check(
  (select bool_and(m ->> 'title' = 'Alice''s 30th · givers' and m ->> 'body' like 'carol: %')
   from net.calls c, jsonb_array_elements(c.body) m),
  'a givers'' chat push names the list and the sender');
select pg_temp.check(
  (select count(*) from net.calls c, jsonb_array_elements(c.body) m where m ->> 'to' = 'ExponentPushToken[alice]') = 0
  and (select count(*) from net.calls c, jsonb_array_elements(c.body) m where m ->> 'to' = 'ExponentPushToken[bob]') = 1,
  'the other givers hear about it; the owner never does');
delete from net.calls;

-- Leaving the list leaves its chat.
delete from public.list_members where list_id = '11111111-0000-0000-0000-000000000001' and user_id = 'b0000000-0000-0000-0000-000000000002';
select pg_temp.check(pg_temp.members((select id from ids where name = 'list')) = array['c0000000-0000-0000-0000-000000000003']::uuid[],
  'leaving a list leaves its givers'' chat');

-- Cards ---------------------------------------------------------------------------------
insert into public.messages (conversation_id, sender_id, content, card_kind, card_id, card, content_is_fallback)
values ((select id from ids where name = 'list'), 'c0000000-0000-0000-0000-000000000003', 'Shared an item: Espresso machine',
        'item', '22222222-0000-0000-0000-000000000001', '{"name": "Something else", "claimedBy": "x"}', true);
select pg_temp.check(
  (select card ->> 'name' = 'Espresso machine' and (card ->> 'price')::numeric = 279
     and card ->> 'listTitle' = 'Alice''s 30th' and not card ? 'claimedBy' and content_is_fallback
   from public.messages where card_kind = 'item'),
  'an item card is filled in by the database, never with claims');
select pg_temp.fails(
  $$insert into public.messages (conversation_id, sender_id, content, card_kind, card_id)
    values ((select id from ids where name = 'direct'), 'd0000000-0000-0000-0000-000000000004', 'look', 'list', '11111111-0000-0000-0000-000000000001')$$,
  'only share things you can see', 'nobody can share a list they cannot see');
insert into public.messages (conversation_id, sender_id, content, card_kind, card_id)
values ((select id from ids where name = 'group'), 'a0000000-0000-0000-0000-000000000001', 'My list', 'list', '11111111-0000-0000-0000-000000000001');
select pg_temp.check(
  (select card ->> 'ownerName' = 'alice' and (card ->> 'itemCount')::int = 1 from public.messages where card_kind = 'list'),
  'a list card says whose list it is and how many items it has');
select pg_temp.check(
  (select bool_and(m ->> 'title' = 'Crew' and m ->> 'body' = 'alice: My list') from net.calls c, jsonb_array_elements(c.body) m),
  'a group push is titled with the group''s name');

-- Leaving a group ------------------------------------------------------------------------
set role authenticated;
select pg_temp.as_user('a0000000-0000-0000-0000-000000000001');
select public.leave_chat((select id from ids where name = 'group'));
select pg_temp.as_user('b0000000-0000-0000-0000-000000000002');
select public.leave_chat((select id from ids where name = 'group'));
select pg_temp.as_user('c0000000-0000-0000-0000-000000000003');
select public.leave_chat((select id from ids where name = 'group'));
reset role;
select pg_temp.check(not exists (select 1 from public.conversations where id = (select id from ids where name = 'group')),
  'a group is deleted once everyone has left');
