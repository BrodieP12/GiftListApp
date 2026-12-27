-- Messages sent before migration 037. Alice and Bob share a chat; Carol isn't in it.
\ir helpers.sql
insert into auth.users values
 ('a0000000-0000-0000-0000-000000000001'), ('b0000000-0000-0000-0000-000000000002'), ('c0000000-0000-0000-0000-000000000003');
insert into public.profiles (id, display_name, given_name) values
 ('a0000000-0000-0000-0000-000000000001', 'alice', 'Alice'),
 ('b0000000-0000-0000-0000-000000000002', 'bob', 'Bob'),
 ('c0000000-0000-0000-0000-000000000003', 'carol', 'Carol');
insert into public.friends (requester_id, addressee_id, status) values
 ('b0000000-0000-0000-0000-000000000002', 'a0000000-0000-0000-0000-000000000001', 'accepted');
insert into public.push_tokens (token, user_id, platform) values
 ('ExponentPushToken[bob]', 'b0000000-0000-0000-0000-000000000002', 'android');
insert into public.conversations (id) values ('c1000000-0000-0000-0000-000000000001');
insert into public.conversation_participants (conversation_id, user_id) values
 ('c1000000-0000-0000-0000-000000000001', 'a0000000-0000-0000-0000-000000000001'),
 ('c1000000-0000-0000-0000-000000000001', 'b0000000-0000-0000-0000-000000000002');
insert into public.messages (conversation_id, sender_id, content, created_at) values
 ('c1000000-0000-0000-0000-000000000001', 'a0000000-0000-0000-0000-000000000001', 'It is a surprise', now() - interval '2 hours'),
 ('c1000000-0000-0000-0000-000000000001', 'b0000000-0000-0000-0000-000000000002', E'Lunch at the café? 🎁\nSaturday', now() - interval '1 hour');
