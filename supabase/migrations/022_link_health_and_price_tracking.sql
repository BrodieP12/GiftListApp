-- 022_link_health_and_price_tracking.sql
--
-- Groundwork for dead-link detection (#142/#165) and price tracking
-- (#67/#227). Nothing here is visible in the app until the
-- dead-link-detection and price-tracking PostHog flags are on, and nothing
-- runs until the checks are scheduled (supabase/later/schedule_item_checks.sql).
--
-- Results live in their own tables, not on items: a background check never
-- changes an item row, so it never bumps updated_at, fires item triggers or
-- sends realtime updates to everyone viewing the list.
--
-- Dead links:
-- - item_link_checks: the latest check of each item's link. A link only
--   counts as 'broken' after two broken checks in a row; one bad answer is
--   re-checked the next day. The checked url is stored, and people only see
--   a result while it matches the item's current link, so editing the link
--   hides the old result straight away.
-- - next_item_links_to_check() / record_item_link_check(): used by the
--   check-item-links Edge Function (service role only).
--
-- Price tracking:
-- - price_alerts: "tell me if this drops to $X". Private to the person who
--   set it (the list owner never sees who is watching what). At most 50
--   active alerts each, which also caps how many pages the server fetches.
-- - item_price_checks / price_history: the latest price read for each
--   watched item, and every successful read (kept 180 days) for a price
--   chart. People see history only for items they can see.
-- - next_prices_to_check() / record_item_price(): used by the check-prices
--   Edge Function. record_item_price sends a 'price_drop' push to each
--   watcher whose target is met, once per new low; if the price goes back
--   above the target, the next drop alerts again.
--
-- Undo: supabase/rollbacks/022_rollback.sql

begin;

-- Dead links -----------------------------------------------------------------

create table if not exists public.item_link_checks (
  item_id uuid primary key references public.items (id) on delete cascade,
  url text not null,
  status text not null default 'unknown' check (status in ('ok', 'broken', 'unknown')),
  http_status int,
  reason text check (reason is null or length(reason) <= 40),
  broken_streak int not null default 0,
  checked_at timestamptz not null default now()
);
alter table public.item_link_checks enable row level security;
revoke all on table public.item_link_checks from anon, authenticated;
grant select on table public.item_link_checks to authenticated;

drop policy if exists "See link checks for items you can see" on public.item_link_checks;
create policy "See link checks for items you can see"
  on public.item_link_checks for select to authenticated
  using (exists (
    select 1 from public.items i
    where i.id = item_link_checks.item_id and i.url = item_link_checks.url
  ));

-- Items whose link is due a check: never checked, link changed since, one
-- broken answer waiting a day for confirmation, or last checked p_min_age ago.
-- Archived lists are skipped.
create or replace function public.next_item_links_to_check(
  p_limit int default 50,
  p_min_age interval default interval '7 days'
)
returns table (item_id uuid, url text)
language sql
stable
security definer
set search_path = ''
as $$
  select i.id, i.url
  from public.items i
  join public.lists l on l.id = i.list_id
  left join public.item_link_checks c on c.item_id = i.id
  where i.url ~* '^https?://'
    and not coalesce(l.is_archived, false)
    and (
      c.item_id is null
      or c.url is distinct from i.url
      or (c.broken_streak = 1 and c.checked_at < now() - interval '20 hours')
      or c.checked_at < now() - p_min_age
    )
  order by (c.item_id is null or c.url is distinct from i.url) desc, c.checked_at nulls first, i.id
  limit least(greatest(coalesce(p_limit, 50), 1), 200);
$$;

-- Saves one check. p_result is what this check found ('ok', 'broken' or
-- 'unknown'); the stored status only turns 'broken' on the second broken
-- check in a row, and an 'unknown' check (blocked, timed out) keeps the last
-- status. Ignored if the item's link changed while it was being checked.
-- Returns the stored status, or null if ignored.
create or replace function public.record_item_link_check(
  p_item_id uuid,
  p_url text,
  p_result text,
  p_http_status int default null,
  p_reason text default null
)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_prev public.item_link_checks%rowtype;
  v_streak int;
  v_status text;
begin
  if p_result not in ('ok', 'broken', 'unknown') then
    raise exception 'Invalid link check result';
  end if;
  if not exists (select 1 from public.items where id = p_item_id and url = p_url) then
    return null;
  end if;

  select * into v_prev from public.item_link_checks where item_id = p_item_id for update;
  if not found or v_prev.url is distinct from p_url then
    v_prev.broken_streak := 0;
    v_prev.status := 'unknown';
  end if;

  v_streak := case p_result
    when 'broken' then v_prev.broken_streak + 1
    when 'ok' then 0
    else v_prev.broken_streak
  end;
  v_status := case
    when p_result = 'ok' then 'ok'
    when p_result = 'broken' and v_streak >= 2 then 'broken'
    else v_prev.status
  end;

  insert into public.item_link_checks (item_id, url, status, http_status, reason, broken_streak, checked_at)
  values (p_item_id, p_url, v_status, p_http_status, left(p_reason, 40), v_streak, now())
  on conflict (item_id) do update
    set url = excluded.url,
        status = excluded.status,
        http_status = excluded.http_status,
        reason = excluded.reason,
        broken_streak = excluded.broken_streak,
        checked_at = excluded.checked_at;
  return v_status;
end;
$$;

-- Price tracking -------------------------------------------------------------

create table if not exists public.price_alerts (
  id uuid primary key default gen_random_uuid(),
  item_id uuid not null references public.items (id) on delete cascade,
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  target_price numeric(10, 2) not null check (target_price > 0),
  is_active boolean not null default true,
  last_notified_price numeric(10, 2),
  last_notified_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (item_id, user_id)
);
create index if not exists price_alerts_active_item_idx on public.price_alerts (item_id) where is_active;
alter table public.price_alerts enable row level security;
revoke all on table public.price_alerts from anon, authenticated;
grant select, delete on table public.price_alerts to authenticated;
-- Only these columns: when an alert last fired is the server's to set.
grant insert (item_id, target_price, is_active) on table public.price_alerts to authenticated;
grant update (target_price, is_active) on table public.price_alerts to authenticated;

drop policy if exists "Manage your own price alerts" on public.price_alerts;
create policy "Manage your own price alerts"
  on public.price_alerts for all to authenticated
  using (user_id = auth.uid())
  with check (
    user_id = auth.uid()
    and exists (select 1 from public.items i where i.id = price_alerts.item_id)
  );

-- Caps active alerts per person, and lets a changed target alert again.
create or replace function public.price_alerts_before_write()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.is_active and (tg_op = 'INSERT' or not old.is_active) and (
    select count(*) from public.price_alerts a
    where a.user_id = new.user_id and a.is_active and a.id <> new.id
  ) >= 50 then
    raise exception 'You can watch up to 50 prices at a time';
  end if;
  if tg_op = 'UPDATE' then
    if new.target_price is distinct from old.target_price or (new.is_active and not old.is_active) then
      new.last_notified_price := null;
      new.last_notified_at := null;
    end if;
    new.updated_at := now();
  end if;
  return new;
end;
$$;
drop trigger if exists price_alerts_before_write on public.price_alerts;
create trigger price_alerts_before_write
  before insert or update on public.price_alerts
  for each row execute function public.price_alerts_before_write();

create table if not exists public.item_price_checks (
  item_id uuid primary key references public.items (id) on delete cascade,
  url text not null,
  price numeric(10, 2),
  currency text,
  failures int not null default 0,
  checked_at timestamptz not null default now()
);
alter table public.item_price_checks enable row level security;
revoke all on table public.item_price_checks from anon, authenticated;

create table if not exists public.price_history (
  id bigint generated always as identity primary key,
  item_id uuid not null references public.items (id) on delete cascade,
  url text not null,
  price numeric(10, 2) not null check (price > 0),
  currency text check (currency is null or currency ~ '^[A-Z]{3}$'),
  checked_at timestamptz not null default now()
);
create index if not exists price_history_item_idx on public.price_history (item_id, checked_at desc);
alter table public.price_history enable row level security;
revoke all on table public.price_history from anon, authenticated;
grant select on table public.price_history to authenticated;

drop policy if exists "See price history for items you can see" on public.price_history;
create policy "See price history for items you can see"
  on public.price_history for select to authenticated
  using (exists (
    select 1 from public.items i
    where i.id = price_history.item_id and i.url = price_history.url
  ));

-- Items with an active alert whose price is due a check (about daily). An
-- item whose page keeps failing is tried less often: after 3 failures in a
-- row, weekly.
create or replace function public.next_prices_to_check(
  p_limit int default 50,
  p_min_age interval default interval '20 hours'
)
returns table (item_id uuid, url text)
language sql
stable
security definer
set search_path = ''
as $$
  select i.id, i.url
  from public.items i
  join public.lists l on l.id = i.list_id
  left join public.item_price_checks c on c.item_id = i.id
  where i.url ~* '^https?://'
    and not coalesce(l.is_archived, false)
    and exists (select 1 from public.price_alerts a where a.item_id = i.id and a.is_active)
    and (
      c.item_id is null
      or c.url is distinct from i.url
      or c.checked_at < now() - case when c.failures >= 3 then interval '7 days' else p_min_age end
    )
  order by c.checked_at nulls first, i.id
  limit least(greatest(coalesce(p_limit, 50), 1), 200);
$$;

-- Saves one price read (p_price null = the page gave no price) and alerts
-- watchers whose target is met. Ignored if the item's link changed while it
-- was being checked. Returns how many people were alerted.
create or replace function public.record_item_price(
  p_item_id uuid,
  p_url text,
  p_price numeric,
  p_currency text default null
)
returns int
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_item record;
  v_currency text := case when upper(btrim(p_currency)) ~ '^[A-Z]{3}$' then upper(btrim(p_currency)) end;
  v_price_text text;
  v_alert record;
  v_sent int := 0;
begin
  select i.id, i.name, i.list_id, l.owner_id
  into v_item
  from public.items i join public.lists l on l.id = i.list_id
  where i.id = p_item_id and i.url = p_url;
  if not found then
    return 0;
  end if;

  if p_price is null or p_price <= 0 then
    insert into public.item_price_checks (item_id, url, failures, checked_at)
    values (p_item_id, p_url, 1, now())
    on conflict (item_id) do update
      set failures = case when public.item_price_checks.url = excluded.url
                          then public.item_price_checks.failures + 1 else 1 end,
          url = excluded.url,
          checked_at = excluded.checked_at;
    return 0;
  end if;

  insert into public.item_price_checks (item_id, url, price, currency, failures, checked_at)
  values (p_item_id, p_url, round(p_price, 2), v_currency, 0, now())
  on conflict (item_id) do update
    set url = excluded.url, price = excluded.price, currency = excluded.currency,
        failures = 0, checked_at = excluded.checked_at;

  insert into public.price_history (item_id, url, price, currency)
  values (p_item_id, p_url, round(p_price, 2), v_currency);
  delete from public.price_history
  where item_id = p_item_id and checked_at < now() - interval '180 days';

  -- Back above the target: the next drop alerts again.
  update public.price_alerts
  set last_notified_price = null, last_notified_at = null
  where item_id = p_item_id and is_active and last_notified_price is not null
    and round(p_price, 2) > target_price;

  v_price_text := case
    when v_currency is null or v_currency = 'USD' then '$' || to_char(round(p_price, 2), 'FM999999990.00')
    else to_char(round(p_price, 2), 'FM999999990.00') || ' ' || v_currency
  end;

  for v_alert in
    select a.id, a.user_id
    from public.price_alerts a
    where a.item_id = p_item_id
      and a.is_active
      and round(p_price, 2) <= a.target_price
      and (a.last_notified_price is null or round(p_price, 2) < a.last_notified_price)
      -- Still on the list (or its owner); a lapsed member hears nothing.
      and (a.user_id = v_item.owner_id or exists (
        select 1 from public.list_members m where m.list_id = v_item.list_id and m.user_id = a.user_id))
    for update of a
  loop
    update public.price_alerts
    set last_notified_price = round(p_price, 2), last_notified_at = now()
    where id = v_alert.id;
    begin
      perform public.send_push(
        array[v_alert.user_id],
        'price_drop',
        'Price drop',
        public.push_clip('"' || coalesce(v_item.name, 'An item') || '" is now ' || v_price_text || '.'),
        jsonb_build_object(
          'eventType', 'price_drop',
          'listId', v_item.list_id,
          'ownerId', v_item.owner_id,
          'itemId', p_item_id
        )
      );
    exception when others then
      raise warning 'record_item_price: push failed: %', sqlerrm;
    end;
    v_sent := v_sent + 1;
  end loop;
  return v_sent;
end;
$$;

-- Only the Edge Functions (service role) run the checker functions.
revoke execute on function public.next_item_links_to_check(int, interval) from public, anon, authenticated;
revoke execute on function public.record_item_link_check(uuid, text, text, int, text) from public, anon, authenticated;
revoke execute on function public.next_prices_to_check(int, interval) from public, anon, authenticated;
revoke execute on function public.record_item_price(uuid, text, numeric, text) from public, anon, authenticated;
revoke execute on function public.price_alerts_before_write() from public, anon, authenticated;
grant execute on function public.next_item_links_to_check(int, interval) to service_role;
grant execute on function public.record_item_link_check(uuid, text, text, int, text) to service_role;
grant execute on function public.next_prices_to_check(int, interval) to service_role;
grant execute on function public.record_item_price(uuid, text, numeric, text) to service_role;

commit;
