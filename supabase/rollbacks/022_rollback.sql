-- Undoes 022_link_health_and_price_tracking.sql. Unschedule the checks first
-- (see supabase/later/schedule_item_checks.sql), or they will fail every run.
-- Drops all link-check results, price alerts and price history.

begin;

drop function if exists public.record_item_price(uuid, text, numeric, text);
drop function if exists public.next_prices_to_check(int, interval);
drop function if exists public.record_item_link_check(uuid, text, text, int, text);
drop function if exists public.next_item_links_to_check(int, interval);

drop table if exists public.price_history;
drop table if exists public.item_price_checks;
drop trigger if exists price_alerts_before_write on public.price_alerts;
drop table if exists public.price_alerts;
drop function if exists public.price_alerts_before_write();
drop table if exists public.item_link_checks;

commit;
