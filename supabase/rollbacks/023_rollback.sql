-- Undoes 023_item_offers_and_retailer_icons.sql. The retailer-icons bucket is
-- left in place (Supabase won't drop a bucket that still holds files);
-- empty it in the dashboard and delete it there if wanted.

begin;

drop function if exists public.latest_item_prices(uuid[]);
drop function if exists public.use_offer_lookup(uuid, int);
drop table if exists public.retailer_icons;
drop table if exists public.offer_lookups;
drop table if exists public.item_offers;

commit;
