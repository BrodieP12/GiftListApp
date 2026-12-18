-- 032_search_allowance.sql
--
-- One daily allowance of online searches per account, shared by everything
-- that spends Tavily credit: "See where it's sold" (item-offers), "Find
-- Online & Auto-Fill" (find-product-listing) and the search used when a shop
-- page can't be read while adding an item from a link (extract-product).
-- Before this only "See where it's sold" was limited (20 a day, 023).
--
-- - The allowance is app_config 'search_limits' -> 'per_day' (20 to start),
--   so it can be changed in the SQL editor without a release.
-- - Searches are counted in 023's offer_lookups table (one row per person
--   per day, UTC), so today's "See where it's sold" searches already count.
-- - use_search() (service role) counts one search and says whether it's
--   allowed; my_search_allowance() (the app) shows how many are left.
-- - 023's use_offer_lookup() stays, for item-offers versions deployed before
--   this one.
--
-- Undo: supabase/rollbacks/032_rollback.sql

begin;

insert into public.app_config (key, value)
values ('search_limits', '{"per_day": 20}'::jsonb)
on conflict (key) do nothing;

/** Searches each account gets a day: app_config, else 20. */
create or replace function public.search_daily_limit()
returns integer
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(
    (select case when (c.value ->> 'per_day') ~ '^[0-9]{1,5}$' then (c.value ->> 'per_day')::integer end
     from public.app_config c where c.key = 'search_limits'),
    20);
$$;

-- Counts one search for p_user today. False, and nothing counted, once
-- they've used today's allowance.
create or replace function public.use_search(p_user uuid)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_limit integer := public.search_daily_limit();
  v_count integer;
begin
  if p_user is null then
    return false;
  end if;
  insert into public.offer_lookups (user_id, day, count)
  values (p_user, current_date, 0)
  on conflict (user_id, day) do nothing;

  update public.offer_lookups
  set count = count + 1
  where user_id = p_user and day = current_date and count < v_limit
  returning count into v_count;

  delete from public.offer_lookups where day < current_date - 7;
  return v_count is not null;
end;
$$;

-- For the app: today's allowance. resets_at is the next midnight, UTC.
create or replace function public.my_search_allowance()
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'limit', public.search_daily_limit(),
    'used', least(coalesce(
      (select l.count from public.offer_lookups l where l.user_id = auth.uid() and l.day = current_date), 0),
      public.search_daily_limit()),
    'resets_at', ((current_date + 1)::timestamp at time zone 'UTC')
  )
  where auth.uid() is not null;
$$;

revoke all on function public.search_daily_limit(), public.use_search(uuid), public.my_search_allowance()
  from public, anon, authenticated;
grant execute on function public.use_search(uuid) to service_role;
grant execute on function public.my_search_allowance() to authenticated;

commit;
