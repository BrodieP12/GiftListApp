-- Tests for 013_audit_fixes.sql. Each block raises on failure.
-- Users: o = list owner, m = member, x = stranger, f = friend of o.
insert into auth.users values
  ('00000000-0000-0000-0000-00000000000a'), ('00000000-0000-0000-0000-00000000000b'),
  ('00000000-0000-0000-0000-00000000000c'), ('00000000-0000-0000-0000-00000000000d');
insert into public.profiles (id) select id from auth.users;
\set o '''00000000-0000-0000-0000-00000000000a'''
\set m '''00000000-0000-0000-0000-00000000000b'''
\set x '''00000000-0000-0000-0000-00000000000c'''
\set f '''00000000-0000-0000-0000-00000000000d'''

create function pg_temp.expect(ok boolean, what text) returns void language plpgsql as $$
begin if not ok then raise exception 'FAILED: %', what; end if; end $$;
create function pg_temp.as_user(uid text) returns void language plpgsql as $$
begin perform set_config('test.uid', uid, false); end $$;

-- ---------------------------------------------------------------- share codes
set role authenticated;
select pg_temp.as_user(:o);
insert into public.lists (id, owner_id, title, is_private)
  values ('10000000-0000-0000-0000-000000000001', :o, 'Shared', false);
insert into public.lists (id, owner_id, title, is_private, share_code)
  values ('10000000-0000-0000-0000-000000000002', :o, 'Old app', false, 'ABC1234');
insert into public.lists (id, owner_id, title, is_private, share_code)
  values ('10000000-0000-0000-0000-000000000003', :o, 'Private', true, 'ZZZ9999');
reset role;

select pg_temp.expect((select share_code ~ '^[A-Z0-9]{7}$' from public.lists
  where id = '10000000-0000-0000-0000-000000000001'), 'a new sharable list gets a code');
select pg_temp.expect((select share_code = 'ABC1234' from public.lists
  where id = '10000000-0000-0000-0000-000000000002'), 'a code sent by an older app is kept on create');
select pg_temp.expect((select share_code is null from public.lists
  where id = '10000000-0000-0000-0000-000000000003'), 'a private list has no code');

create temp table before_code as
  select share_code from public.lists where id = '10000000-0000-0000-0000-000000000001';
grant select on before_code to authenticated;
set role authenticated;
select pg_temp.as_user(:o);
update public.lists set title = 'Renamed', is_private = false
  where id = '10000000-0000-0000-0000-000000000001';
update public.lists set share_code = 'NEW0000'
  where id = '10000000-0000-0000-0000-000000000001';
reset role;
select pg_temp.expect((select l.share_code = b.share_code from public.lists l, before_code b
  where l.id = '10000000-0000-0000-0000-000000000001'), 'saving a sharable list keeps its code');

update public.lists set is_private = true where id = '10000000-0000-0000-0000-000000000001';
select pg_temp.expect((select share_code is null from public.lists
  where id = '10000000-0000-0000-0000-000000000001'), 'making a list private removes its code');
update public.lists set is_private = false where id = '10000000-0000-0000-0000-000000000001';
select pg_temp.expect((select l.share_code is not null and l.share_code <> b.share_code
  from public.lists l, before_code b where l.id = '10000000-0000-0000-0000-000000000001'),
  'sharing again gives a fresh code');

-- ------------------------------------------------------------- list members
insert into public.list_members values ('10000000-0000-0000-0000-000000000001', :m, 'member');
insert into public.items (id, list_id, owner_id, name)
  values ('20000000-0000-0000-0000-000000000001', '10000000-0000-0000-0000-000000000001', :o, 'Bike');
insert into public.claims values ('20000000-0000-0000-0000-000000000001',
  '10000000-0000-0000-0000-000000000001', :m, :o);

set role authenticated;
select pg_temp.as_user(:o);
do $$ begin
  insert into public.list_members values ('10000000-0000-0000-0000-000000000001',
    '00000000-0000-0000-0000-00000000000c', 'member');
  raise exception 'FAILED: the owner added a stranger to the list';
exception when insufficient_privilege then null;
end $$;
-- The owner's own row can't be removed.
delete from public.list_members where list_id = '10000000-0000-0000-0000-000000000001' and role = 'owner';
reset role;
select pg_temp.expect((select count(*) = 1 from public.list_members
  where list_id = '10000000-0000-0000-0000-000000000001' and role = 'owner'), 'owner row stays');

set role authenticated;
select pg_temp.as_user(:x);
delete from public.list_members where list_id = '10000000-0000-0000-0000-000000000001';
select pg_temp.as_user(:m);
delete from public.list_members where list_id = '10000000-0000-0000-0000-000000000001' and user_id = :m;
reset role;
select pg_temp.expect((select count(*) = 1 from public.list_members
  where list_id = '10000000-0000-0000-0000-000000000001'), 'member left; stranger removed nobody');
select pg_temp.expect((select count(*) = 0 from public.claims), 'leaving released the member''s claims');

insert into public.list_members values ('10000000-0000-0000-0000-000000000001', :m, 'member');
set role authenticated;
select pg_temp.as_user(:o);
delete from public.list_members where list_id = '10000000-0000-0000-0000-000000000001' and user_id = :m;
reset role;
select pg_temp.expect((select count(*) = 1 from public.list_members
  where list_id = '10000000-0000-0000-0000-000000000001'), 'owner removed the member');

-- ----------------------------------------------------------------- messages
insert into public.friends (requester_id, addressee_id, status) values (:o, :f, 'accepted');
insert into public.conversations (id) values ('30000000-0000-0000-0000-000000000001');
insert into public.conversation_participants values
  ('30000000-0000-0000-0000-000000000001', :o), ('30000000-0000-0000-0000-000000000001', :f);

set role authenticated;
select pg_temp.as_user(:f);
insert into public.messages (conversation_id, sender_id, content)
  values ('30000000-0000-0000-0000-000000000001', :f, 'hi');
do $$ begin
  insert into public.messages (conversation_id, sender_id, content)
    values ('30000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-00000000000d', repeat('a', 2001));
  raise exception 'FAILED: a 2001-character message was accepted';
exception when check_violation then null;
end $$;
reset role;

delete from public.friends;
set role authenticated;
select pg_temp.as_user(:f);
do $$ begin
  insert into public.messages (conversation_id, sender_id, content)
    values ('30000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-00000000000d', 'still there?');
  raise exception 'FAILED: a removed friend could still send a message';
exception when insufficient_privilege then null;
end $$;
reset role;

-- ------------------------------------------------------------- item edits
select pg_temp.expect((select updated_at is null from public.items
  where id = '20000000-0000-0000-0000-000000000001'), 'a new item has not been edited');
set role authenticated;
select pg_temp.as_user(:o);
update public.items set name = 'Red bike', updated_at = '2000-01-01'
  where id = '20000000-0000-0000-0000-000000000001';
reset role;
select pg_temp.expect((select updated_at > now() - interval '1 minute' from public.items
  where id = '20000000-0000-0000-0000-000000000001'), 'an edit is stamped with the server time');
create temp table stamped as select updated_at from public.items
  where id = '20000000-0000-0000-0000-000000000001';
grant select on stamped to authenticated;
set role authenticated;
select pg_temp.as_user(:o);
update public.items set name = 'Red bike' where id = '20000000-0000-0000-0000-000000000001';
reset role;
select pg_temp.expect((select i.updated_at = s.updated_at from public.items i, stamped s
  where i.id = '20000000-0000-0000-0000-000000000001'), 'saving without changes keeps the stamp');
insert into public.list_members values ('10000000-0000-0000-0000-000000000001', :m, 'member')
  on conflict do nothing;
set role authenticated;
select pg_temp.as_user(:m);
update public.items set name = 'Hacked' where id = '20000000-0000-0000-0000-000000000001';
reset role;
select pg_temp.expect((select name = 'Red bike' from public.items
  where id = '20000000-0000-0000-0000-000000000001'), 'a member cannot edit the owner''s item');
select pg_temp.expect(not has_function_privilege('authenticated', 'public.stamp_item_updated_at()', 'execute'),
  'the stamp trigger function is not callable');
delete from public.list_members where list_id = '10000000-0000-0000-0000-000000000001' and user_id = :m;

-- --------------------------------------------------------- account deletion
insert into public.list_members values ('10000000-0000-0000-0000-000000000001', :m, 'member');
insert into public.claims values ('20000000-0000-0000-0000-000000000001',
  '10000000-0000-0000-0000-000000000001', :m, :o);
delete from auth.users where id = :m;
select pg_temp.expect((select count(*) = 0 from public.claims), 'deleting a claimer removes their claims');
delete from auth.users where id = :o;
select pg_temp.expect((select count(*) = 0 from public.items), 'deleting an owner removes their items');

-- ----------------------------------------------------------------- feedback
insert into public.feedback (user_id, user_email, text) values (null, null, 'anonymous works');

-- -------------------------------------------------------------- privileges
select pg_temp.expect(not has_function_privilege('authenticated', 'public.add_owner_as_member()', 'execute'),
  'trigger functions are not callable');
select pg_temp.expect(not has_function_privilege('anon', 'public.can_message(uuid)', 'execute'),
  'signed-out callers cannot call can_message');
