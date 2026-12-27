-- After the rollback.
\ir helpers.sql
select pg_temp.check((select array_agg(content order by created_at) from public.messages)
  = array['It is a surprise', E'Lunch at the café? 🎁\nSaturday', 'After the switch'], 'the rollback brings every message back');
delete from net.calls;
insert into public.messages (conversation_id, sender_id, content) values
 ('c1000000-0000-0000-0000-000000000001', 'a0000000-0000-0000-0000-000000000001', 'Plain again');
select pg_temp.check((select content from public.messages order by created_at desc limit 1) = 'Plain again', 'and sending works as before');
select pg_temp.check((select count(*) from net.calls where body::text like '%Plain again%') = 1, 'with its push');
