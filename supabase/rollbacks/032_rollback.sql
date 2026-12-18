-- Undoes 032_search_allowance.sql. "See where it's sold" keeps its own limit
-- (023's use_offer_lookup); the other searches are no longer limited, so
-- roll back the Edge Functions first.

begin;
drop function if exists public.my_search_allowance();
drop function if exists public.use_search(uuid);
drop function if exists public.search_daily_limit();
delete from public.app_config where key = 'search_limits';
commit;
