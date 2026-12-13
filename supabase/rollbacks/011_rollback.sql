-- 011_rollback.sql
--
-- Undoes 011_push_notifications.sql: stops all push notifications and
-- deletes every saved device token. The app keeps working; it just can't
-- save tokens any more (it logs the error and carries on), and in-app
-- notifications are unaffected. pg_net is left installed.
-- If 012 is applied, run 012_rollback.sql first.

begin;

drop trigger if exists push_on_friends on public.friends;
drop trigger if exists push_on_message on public.messages;
drop trigger if exists push_on_item on public.items;
drop trigger if exists push_on_list_member on public.list_members;
drop trigger if exists push_on_claim on public.claims;

drop function if exists public.push_on_friends();
drop function if exists public.push_on_message();
drop function if exists public.push_on_item();
drop function if exists public.push_on_list_member();
drop function if exists public.push_on_claim();
drop function if exists public.send_push(uuid[], text, text, text, jsonb);
drop function if exists public.prune_dead_push_tokens();
drop function if exists public.push_event_enabled(uuid, text);
drop function if exists public.push_display_name(uuid);
drop function if exists public.push_clip(text);
drop function if exists public.register_push_token(text, text);
drop function if exists public.unregister_push_token(text);

drop table if exists public.push_sends;
drop table if exists public.push_tokens;

commit;
