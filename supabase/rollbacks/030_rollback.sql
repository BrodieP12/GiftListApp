-- Undoes 030_order_tracking.sql. Forwarding addresses and every order found
-- through them are deleted; claim stages already moved by an order stay.

begin;

drop function if exists public.inbound_email_secret();
drop function if exists public.record_tracked_order(uuid, jsonb);
drop function if exists public.record_gmail_forwarding_code(text, text);
drop function if exists public.order_email_context(text);
drop function if exists public.order_for_gift(uuid);
drop function if exists public.delete_tracked_order(uuid);
drop function if exists public.dismiss_order_item(uuid);
drop function if exists public.link_order_item(uuid, uuid);
drop function if exists public.my_deliveries();
drop function if exists public.order_tracking_status();
drop function if exists public.disable_order_tracking();
drop function if exists public.enable_order_tracking();
drop function if exists public.order_gift_candidates(uuid);
drop function if exists public.order_claim_stage(text);
drop function if exists public.advance_claim_from_order(uuid, uuid, text);
drop function if exists public.order_status_rank(text);
drop function if exists public.order_date(text);

drop table if exists public.tracked_order_items;
drop table if exists public.tracked_orders;
drop table if exists public.order_forwarding;

commit;
