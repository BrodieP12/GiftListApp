-- 023_item_offers_and_retailer_icons.sql
--
-- Other shops selling the same item, shop icons, and the latest tracked
-- prices for the list screen. Nothing here shows in the app until the
-- compare-prices / price-tracking flags are on, except shop icons, which
-- only replace the plain link icon once a shop's icon has been fetched.
--
-- - item_offers: the last search for an item at other shops (item-offers
--   Edge Function). One row per item, shared by everyone who can see it, so
--   a search costs one lookup however many people open the item. Hidden as
--   soon as the item's link changes, like migration 022's results.
-- - offer_lookups / use_offer_lookup(): at most 20 fresh searches per person
--   per day (each one costs a paid web search).
-- - retailer_icons + the public retailer-icons bucket: each shop's icon,
--   fetched once by the retailer-icons Edge Function. Shop domains and
--   their icons are public, so anyone signed in can read the list.
-- - latest_item_prices(): the newest tracked price per item, for showing a
--   price drop on the list. Runs as the caller, so price_history's rules
--   (022) decide what it returns.
--
-- Undo: supabase/rollbacks/023_rollback.sql

begin;

-- Other shops ------------------------------------------------------------------

create table if not exists public.item_offers (
  item_id uuid primary key references public.items (id) on delete cascade,
  url text,
  search_query text check (search_query is null or length(search_query) <= 200),
  offers jsonb not null default '[]'::jsonb check (jsonb_typeof(offers) = 'array'),
  searched_at timestamptz not null default now()
);
alter table public.item_offers enable row level security;
revoke all on table public.item_offers from anon, authenticated;
grant select on table public.item_offers to authenticated;

drop policy if exists "See other shops for items you can see" on public.item_offers;
create policy "See other shops for items you can see"
  on public.item_offers for select to authenticated
  using (exists (
    select 1 from public.items i
    where i.id = item_offers.item_id and i.url is not distinct from item_offers.url
  ));

create table if not exists public.offer_lookups (
  user_id uuid not null references auth.users (id) on delete cascade,
  day date not null default current_date,
  count int not null default 0,
  primary key (user_id, day)
);
alter table public.offer_lookups enable row level security;
revoke all on table public.offer_lookups from anon, authenticated;

-- Counts one search for p_user today. False once they've had p_limit today.
create or replace function public.use_offer_lookup(p_user uuid, p_limit int default 20)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_count int;
begin
  insert into public.offer_lookups (user_id, day, count)
  values (p_user, current_date, 1)
  on conflict (user_id, day) do update set count = public.offer_lookups.count + 1
  returning count into v_count;
  delete from public.offer_lookups where day < current_date - 7;
  return v_count <= p_limit;
end;
$$;

-- Shop icons -------------------------------------------------------------------

create table if not exists public.retailer_icons (
  domain text primary key check (domain ~ '^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$' and length(domain) <= 253),
  -- Path in the retailer-icons bucket; null when no icon could be fetched.
  object_path text,
  fetched_at timestamptz not null default now()
);
alter table public.retailer_icons enable row level security;
revoke all on table public.retailer_icons from anon, authenticated;
grant select on table public.retailer_icons to authenticated;

drop policy if exists "Anyone signed in can see shop icons" on public.retailer_icons;
create policy "Anyone signed in can see shop icons"
  on public.retailer_icons for select to authenticated
  using (true);

-- Public bucket: icons are shown by URL. Only the Edge Function (service
-- role) writes; there are no write policies for app users.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'retailer-icons', 'retailer-icons', true, 262144,
  array['image/png', 'image/x-icon', 'image/vnd.microsoft.icon', 'image/jpeg', 'image/webp', 'image/gif']
)
on conflict (id) do nothing;

-- Latest tracked prices ------------------------------------------------------

create or replace function public.latest_item_prices(p_item_ids uuid[])
returns table (item_id uuid, price numeric, currency text, checked_at timestamptz)
language sql
stable
security invoker
set search_path = ''
as $$
  select distinct on (h.item_id) h.item_id, h.price, h.currency, h.checked_at
  from public.price_history h
  where h.item_id = any (p_item_ids[1:500])
  order by h.item_id, h.checked_at desc;
$$;

revoke execute on function public.use_offer_lookup(uuid, int) from public, anon, authenticated;
grant execute on function public.use_offer_lookup(uuid, int) to service_role;
revoke execute on function public.latest_item_prices(uuid[]) from public, anon;
grant execute on function public.latest_item_prices(uuid[]) to authenticated;

commit;
