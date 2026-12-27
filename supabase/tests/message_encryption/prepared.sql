-- After 037 alone: nothing is encrypted, and the new read path already works.
\ir helpers.sql
select pg_temp.check((select bool_and(content_encrypted is null) from public.messages), 'nothing is encrypted yet');
select pg_temp.check((select length(secret) from vault.secrets where name = 'messages_key') = 64, 'a 256-bit key is in Vault');

grant select on public.conversation_participants to authenticated;
select pg_temp.as_user('b0000000-0000-0000-0000-000000000002');
set role authenticated;
select pg_temp.check(pg_temp.texts() = array['It is a surprise', E'Lunch at the café? 🎁\nSaturday'], 'someone in the chat reads it, oldest first');
select pg_temp.check(pg_temp.texts(true) = array[E'Lunch at the café? 🎁\nSaturday'], 'the inbox gets only the newest');
reset role;
