-- 030_order_tracking.sql
--
-- Order tracking from email (#204, #221, #46). Each person can turn on a
-- private forwarding address, orders-<token>@gifttrack.app. Order and
-- shipping emails they forward there are read by the inbound-email Edge
-- Function (fed by a Cloudflare Email Worker), which keeps only the order
-- details: shop, order number, items, status, carrier, tracking number and
-- expected delivery. The email itself is never stored.
--
-- - An ordered item that clearly matches a gift the person reserved is linked
--   to it, and the claim moves to Bought (or Delivered, with the owner's usual
--   "a gift for you has arrived" push from 024's rules). Anything unsure is
--   only suggested, and waits for the person to confirm it in the app.
-- - Only the person's own claims are ever touched. The list owner sees none
--   of this, as with every other part of a claim.
-- - Not available to under-13 accounts (profiles.is_minor).
-- - Turning it off deletes the address and every order found through it.
-- - Orders are deleted 120 days after their last update.
--
-- Push: 'order_tracking' to the person, at most one per email.
--
-- Nothing here is readable directly; the app goes through the functions
-- below, and the Edge Function through the service-role ones.
--
-- Undo: supabase/rollbacks/030_rollback.sql

begin;

create table if not exists public.order_forwarding (
  user_id uuid primary key references public.profiles (id) on delete cascade,
  token text not null unique,
  created_at timestamptz not null default now(),
  last_email_at timestamptz,
  -- Gmail sends a confirmation code to a new forwarding address; it's shown
  -- to the person in the app so they can finish setting up the filter.
  gmail_code text,
  gmail_code_at timestamptz,
  constraint order_forwarding_token_check check (token ~ '^[a-z0-9]{12}$'),
  constraint order_forwarding_code_check check (gmail_code is null or gmail_code ~ '^[0-9]{6,12}$')
);

create table if not exists public.tracked_orders (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles (id) on delete cascade,
  retailer text not null,
  order_number text,
  status text not null default 'ordered',
  carrier text,
  tracking_number text,
  tracking_url text,
  ordered_on date,
  expected_on date,
  delivered_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint tracked_orders_retailer_check check (char_length(retailer) between 1 and 80),
  constraint tracked_orders_number_check check (order_number is null or char_length(order_number) between 1 and 60),
  constraint tracked_orders_status_check
    check (status in ('ordered', 'shipped', 'out_for_delivery', 'delivered', 'cancelled')),
  constraint tracked_orders_carrier_check check (carrier is null or char_length(carrier) <= 40),
  constraint tracked_orders_tracking_check check (tracking_number is null or char_length(tracking_number) <= 60),
  constraint tracked_orders_url_check
    check (tracking_url is null or (tracking_url ~ '^https://' and char_length(tracking_url) <= 500))
);

create unique index if not exists tracked_orders_number_key
  on public.tracked_orders (user_id, lower(retailer), order_number)
  where order_number is not null;
create index if not exists tracked_orders_user_idx on public.tracked_orders (user_id, updated_at desc);

create table if not exists public.tracked_order_items (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.tracked_orders (id) on delete cascade,
  user_id uuid not null references public.profiles (id) on delete cascade,
  name text not null,
  price numeric(10, 2),
  quantity integer not null default 1,
  -- The gift it's for: always one of user_id's own claims.
  item_id uuid references public.items (id) on delete set null,
  -- linked: confirmed (by a clear match or by the person); suggested: waiting
  -- for the person; none: no gift found; dismissed: the person said no.
  match text not null default 'none',
  created_at timestamptz not null default now(),
  constraint tracked_order_items_name_check check (char_length(name) between 1 and 200),
  constraint tracked_order_items_quantity_check check (quantity between 1 and 99),
  constraint tracked_order_items_match_check
    check (match in ('linked', 'suggested', 'none', 'dismissed')),
  constraint tracked_order_items_match_item_check
    check ((match in ('linked', 'suggested')) = (item_id is not null))
);

create index if not exists tracked_order_items_order_idx on public.tracked_order_items (order_id);
create index if not exists tracked_order_items_item_idx
  on public.tracked_order_items (user_id, item_id) where item_id is not null;

alter table public.order_forwarding enable row level security;
alter table public.tracked_orders enable row level security;
alter table public.tracked_order_items enable row level security;
revoke all on public.order_forwarding, public.tracked_orders, public.tracked_order_items
  from public, anon, authenticated;

-- Helpers -----------------------------------------------------------------------

/** A YYYY-MM-DD date from an email, or null if it isn't a real date. */
create or replace function public.order_date(p_value text)
returns date
language plpgsql
immutable
set search_path = ''
as $$
begin
  if p_value is null or p_value !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' then
    return null;
  end if;
  return p_value::date;
exception when others then
  return null;
end;
$$;

/** How far along an order status is, so a status only ever moves forward. */
create or replace function public.order_status_rank(p_status text)
returns integer
language sql
immutable
set search_path = ''
as $$
  select case p_status
    when 'ordered' then 1
    when 'shipped' then 2
    when 'out_for_delivery' then 3
    when 'delivered' then 4
    when 'cancelled' then 5
    else 0
  end;
$$;

-- Moves p_user's claim on p_item_id forward to p_stage ('bought' or
-- 'delivered'), never back. Delivered tells the list owner once, exactly as
-- set_claim_stage (024) does. Returns false if it isn't p_user's claim.
create or replace function public.advance_claim_from_order(p_user uuid, p_item_id uuid, p_stage text)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_claim public.claims;
  v_list record;
begin
  if p_stage not in ('bought', 'delivered') then
    return false;
  end if;

  select * into v_claim
  from public.claims c
  where c.item_id = p_item_id and c.claimed_by = p_user
  for update;
  if not found then
    return false;
  end if;

  if v_claim.stage = 'delivered' or (v_claim.stage = 'bought' and p_stage = 'bought') then
    return true;
  end if;

  update public.claims c
  set stage = p_stage,
      bought_at = coalesce(c.bought_at, now()),
      delivered_at = case when p_stage = 'delivered' then coalesce(c.delivered_at, now()) end
  where c.item_id = p_item_id;

  if p_stage = 'delivered' and v_claim.owner_notified_at is null then
    select l.id, l.title, l.owner_id
    into v_list
    from public.items i
    join public.lists l on l.id = i.list_id
    where i.id = p_item_id;

    if found and v_list.owner_id is distinct from p_user then
      update public.claims set owner_notified_at = now() where item_id = p_item_id;
      begin
        perform public.send_push(
          array[v_list.owner_id],
          'gift_delivered',
          'A gift for you has arrived',
          public.push_clip('Something from "' || coalesce(v_list.title, 'your list') || '" has been delivered. No peeking!'),
          jsonb_build_object('eventType', 'gift_delivered', 'listId', v_list.id, 'ownerId', v_list.owner_id)
        );
      exception when others then
        raise warning 'advance_claim_from_order: push failed: %', sqlerrm;
      end;
    end if;
  end if;
  return true;
end;
$$;

revoke all on function public.advance_claim_from_order(uuid, uuid, text) from public, anon, authenticated;

/** The claim stage an order's status means for its linked gifts, or null. */
create or replace function public.order_claim_stage(p_status text)
returns text
language sql
immutable
set search_path = ''
as $$
  select case
    when p_status = 'delivered' then 'delivered'
    when p_status in ('ordered', 'shipped', 'out_for_delivery') then 'bought'
  end;
$$;

-- The gifts p_user has reserved or bought and not yet received: what order
-- items can be matched to. "For" is the list owner's first name.
create or replace function public.order_gift_candidates(p_user uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(jsonb_agg(jsonb_build_object(
           'item_id', i.id,
           'name', i.name,
           'price', i.price,
           'url', i.url,
           'list_title', l.title,
           'for_name', coalesce(nullif(btrim(p.given_name), ''), p.display_name),
           'stage', c.stage
         ) order by c.claimed_at desc), '[]'::jsonb)
  from public.claims c
  join public.items i on i.id = c.item_id
  join public.lists l on l.id = i.list_id
  left join public.profiles p on p.id = l.owner_id
  where c.claimed_by = p_user
    and c.stage in ('reserved', 'bought')
    and l.owner_id is distinct from p_user;
$$;

revoke all on function public.order_gift_candidates(uuid) from public, anon, authenticated;

-- For the app ---------------------------------------------------------------------

-- Turns order tracking on and returns the address token (the same one if it
-- was already on).
create or replace function public.enable_order_tracking()
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_token text;
  v_alphabet constant text := 'abcdefghjkmnpqrstuvwxyz23456789';
  v_bytes bytea;
begin
  if auth.uid() is null then
    raise exception 'not signed in' using errcode = '42501';
  end if;
  if exists (select 1 from public.profiles p where p.id = auth.uid() and coalesce(p.is_minor, false)) then
    raise exception 'not available for this account' using errcode = '42501';
  end if;

  select f.token into v_token from public.order_forwarding f where f.user_id = auth.uid();
  if found then
    return v_token;
  end if;

  loop
    v_bytes := uuid_send(gen_random_uuid());
    v_token := '';
    for i in 0 .. 11 loop
      v_token := v_token || substr(v_alphabet, get_byte(v_bytes, i) % length(v_alphabet) + 1, 1);
    end loop;
    begin
      insert into public.order_forwarding (user_id, token) values (auth.uid(), v_token);
      return v_token;
    exception when unique_violation then
      if exists (select 1 from public.order_forwarding f where f.user_id = auth.uid()) then
        select f.token into v_token from public.order_forwarding f where f.user_id = auth.uid();
        return v_token;
      end if;
      -- A token collision: try another.
    end;
  end loop;
end;
$$;

-- Turns it off and deletes the address and every order found through it.
create or replace function public.disable_order_tracking()
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if auth.uid() is null then
    raise exception 'not signed in' using errcode = '42501';
  end if;
  delete from public.tracked_orders where user_id = auth.uid();
  delete from public.order_forwarding where user_id = auth.uid();
end;
$$;

-- Null when off; else the token, Gmail's confirmation code (for 3 days) and
-- how many orders were found in the last 30 days.
create or replace function public.order_tracking_status()
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select case when f.user_id is null then null else jsonb_build_object(
    'token', f.token,
    'gmail_code', case when f.gmail_code_at > now() - interval '3 days' then f.gmail_code end,
    'last_email_at', f.last_email_at,
    'orders_30_days', (
      select count(*) from public.tracked_orders o
      where o.user_id = f.user_id and o.created_at > now() - interval '30 days')
  ) end
  from (select auth.uid() as uid) me
  left join public.order_forwarding f on f.user_id = me.uid;
$$;

-- Everything for the Deliveries screen: the person's orders, newest first,
-- each with its items and the gift each is (or may be) for; plus the gifts
-- they could link an item to. A link to a gift they no longer hold is hidden.
create or replace function public.my_deliveries()
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'orders', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', o.id,
               'retailer', o.retailer,
               'order_number', o.order_number,
               'status', o.status,
               'carrier', o.carrier,
               'tracking_number', o.tracking_number,
               'tracking_url', o.tracking_url,
               'ordered_on', o.ordered_on,
               'expected_on', o.expected_on,
               'delivered_at', o.delivered_at,
               'updated_at', o.updated_at,
               'items', coalesce((
                 select jsonb_agg(jsonb_build_object(
                          'id', oi.id,
                          'name', oi.name,
                          'price', oi.price,
                          'quantity', oi.quantity,
                          'match', case when oi.item_id is not null and g.item_id is null then 'none' else oi.match end,
                          'gift', case when g.item_id is null then null else jsonb_build_object(
                            'item_id', g.item_id,
                            'name', g.name,
                            'list_id', g.list_id,
                            'list_title', g.list_title,
                            'owner_id', g.owner_id,
                            'for_name', g.for_name,
                            'stage', g.stage) end
                        ) order by oi.created_at, oi.id)
                 from public.tracked_order_items oi
                 left join lateral (
                   select i.id as item_id, i.name, l.id as list_id, l.title as list_title, l.owner_id,
                          coalesce(nullif(btrim(p.given_name), ''), p.display_name) as for_name, c.stage
                   from public.claims c
                   join public.items i on i.id = c.item_id
                   join public.lists l on l.id = i.list_id
                   left join public.profiles p on p.id = l.owner_id
                   where c.item_id = oi.item_id and c.claimed_by = auth.uid()
                 ) g on true
                 where oi.order_id = o.id), '[]'::jsonb)
             ) order by o.updated_at desc)
      from public.tracked_orders o
      where o.user_id = auth.uid()), '[]'::jsonb),
    'gifts', public.order_gift_candidates(auth.uid())
  )
  where auth.uid() is not null;
$$;

-- Links an order item to one of the person's own gifts ("Yes, mark bought" or
-- "Pick a gift") and moves that gift along with the order.
create or replace function public.link_order_item(p_order_item_id uuid, p_item_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_status text;
begin
  if auth.uid() is null then
    raise exception 'not signed in' using errcode = '42501';
  end if;

  select o.status into v_status
  from public.tracked_order_items oi
  join public.tracked_orders o on o.id = oi.order_id
  where oi.id = p_order_item_id and oi.user_id = auth.uid();
  if not found then
    raise exception 'order item not found' using errcode = '42501';
  end if;

  if not exists (select 1 from public.claims c where c.item_id = p_item_id and c.claimed_by = auth.uid()) then
    raise exception 'not your claim' using errcode = '42501';
  end if;

  update public.tracked_order_items set item_id = p_item_id, match = 'linked' where id = p_order_item_id;
  if public.order_claim_stage(v_status) is not null then
    perform public.advance_claim_from_order(auth.uid(), p_item_id, public.order_claim_stage(v_status));
  end if;
end;
$$;

-- "Not a gift": the item is left alone from now on. Doesn't change the gift's
-- stage if it had been linked.
create or replace function public.dismiss_order_item(p_order_item_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if auth.uid() is null then
    raise exception 'not signed in' using errcode = '42501';
  end if;
  update public.tracked_order_items
  set item_id = null, match = 'dismissed'
  where id = p_order_item_id and user_id = auth.uid();
  if not found then
    raise exception 'order item not found' using errcode = '42501';
  end if;
end;
$$;

create or replace function public.delete_tracked_order(p_order_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if auth.uid() is null then
    raise exception 'not signed in' using errcode = '42501';
  end if;
  delete from public.tracked_orders where id = p_order_id and user_id = auth.uid();
end;
$$;

-- The order behind one of the person's gifts, for the item sheet: null if
-- none is linked.
create or replace function public.order_for_gift(p_item_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
           'retailer', o.retailer,
           'order_number', o.order_number,
           'status', o.status,
           'carrier', o.carrier,
           'tracking_number', o.tracking_number,
           'tracking_url', o.tracking_url,
           'expected_on', o.expected_on,
           'delivered_at', o.delivered_at)
  from public.tracked_order_items oi
  join public.tracked_orders o on o.id = oi.order_id
  join public.claims c on c.item_id = oi.item_id and c.claimed_by = oi.user_id
  where oi.item_id = p_item_id and oi.user_id = auth.uid() and oi.match = 'linked'
  order by o.updated_at desc
  limit 1;
$$;

revoke all on function public.enable_order_tracking(), public.disable_order_tracking(),
  public.order_tracking_status(), public.my_deliveries(), public.link_order_item(uuid, uuid),
  public.dismiss_order_item(uuid), public.delete_tracked_order(uuid), public.order_for_gift(uuid)
  from public, anon;
grant execute on function public.enable_order_tracking(), public.disable_order_tracking(),
  public.order_tracking_status(), public.my_deliveries(), public.link_order_item(uuid, uuid),
  public.dismiss_order_item(uuid), public.delete_tracked_order(uuid), public.order_for_gift(uuid)
  to authenticated;

-- For the inbound-email Edge Function (service role only) -----------------------

-- Who an address token belongs to, and what their order items can be matched
-- to; null for an unknown token or an under-13 account.
create or replace function public.order_email_context(p_token text)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object('user_id', f.user_id, 'gifts', public.order_gift_candidates(f.user_id))
  from public.order_forwarding f
  join public.profiles p on p.id = f.user_id
  where f.token = lower(p_token) and not coalesce(p.is_minor, false);
$$;

create or replace function public.record_gmail_forwarding_code(p_token text, p_code text)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
begin
  if p_code is null or p_code !~ '^[0-9]{6,12}$' then
    return false;
  end if;
  update public.order_forwarding
  set gmail_code = p_code, gmail_code_at = now(), last_email_at = now()
  where token = lower(p_token);
  return found;
end;
$$;

-- Saves what the Edge Function read from one email. p_order:
--   { retailer, order_number?, status, carrier?, tracking_number?,
--     tracking_url?, ordered_on?, expected_on?,
--     items: [{ name, price?, quantity?, item_id?, match: linked|suggested|none }] }
-- An order with the same shop and number is updated: its status only moves
-- forward, details are kept unless the new email has them, and items it
-- already has (by name) keep their match. Links are only kept to p_user's own
-- claims. Returns { order_id, linked: [gift names], suggested: count }.
create or replace function public.record_tracked_order(p_user uuid, p_order jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_order public.tracked_orders;
  v_retailer text := left(nullif(btrim(p_order ->> 'retailer'), ''), 80);
  v_number text := left(nullif(btrim(p_order ->> 'order_number'), ''), 60);
  v_status text := coalesce(nullif(p_order ->> 'status', ''), 'ordered');
  v_tracking_url text := nullif(p_order ->> 'tracking_url', '');
  v_item jsonb;
  v_name text;
  v_item_id uuid;
  v_match text;
  v_existing public.tracked_order_items;
  v_linked text[] := '{}';
  v_suggested integer := 0;
  v_stage text;
  v_row record;
  v_for text;
begin
  if v_retailer is null or not exists (select 1 from public.order_forwarding f where f.user_id = p_user) then
    return null;
  end if;
  if public.order_status_rank(v_status) = 0 then
    v_status := 'ordered';
  end if;
  if v_tracking_url is not null and (v_tracking_url !~ '^https://' or char_length(v_tracking_url) > 500) then
    v_tracking_url := null;
  end if;

  if v_number is not null then
    select * into v_order
    from public.tracked_orders o
    where o.user_id = p_user and lower(o.retailer) = lower(v_retailer) and o.order_number = v_number
    for update;
  end if;

  if v_order.id is null then
    insert into public.tracked_orders (
      user_id, retailer, order_number, status, carrier, tracking_number, tracking_url,
      ordered_on, expected_on, delivered_at)
    values (
      p_user, v_retailer, v_number, v_status,
      left(nullif(btrim(p_order ->> 'carrier'), ''), 40),
      left(nullif(btrim(p_order ->> 'tracking_number'), ''), 60),
      v_tracking_url,
      public.order_date(p_order ->> 'ordered_on'),
      public.order_date(p_order ->> 'expected_on'),
      case when v_status = 'delivered' then now() end)
    returning * into v_order;
  else
    update public.tracked_orders o
    set status = case when public.order_status_rank(v_status) > public.order_status_rank(o.status)
                      then v_status else o.status end,
        carrier = coalesce(left(nullif(btrim(p_order ->> 'carrier'), ''), 40), o.carrier),
        tracking_number = coalesce(left(nullif(btrim(p_order ->> 'tracking_number'), ''), 60), o.tracking_number),
        tracking_url = coalesce(v_tracking_url, o.tracking_url),
        ordered_on = coalesce(o.ordered_on, public.order_date(p_order ->> 'ordered_on')),
        expected_on = coalesce(public.order_date(p_order ->> 'expected_on'), o.expected_on),
        delivered_at = case when v_status = 'delivered' then coalesce(o.delivered_at, now()) else o.delivered_at end,
        updated_at = now()
    where o.id = v_order.id
    returning * into v_order;
  end if;

  for v_item in select * from jsonb_array_elements(coalesce(p_order -> 'items', '[]'::jsonb)) limit 20 loop
    v_name := left(nullif(btrim(v_item ->> 'name'), ''), 200);
    continue when v_name is null;
    v_match := coalesce(v_item ->> 'match', 'none');
    v_item_id := case when v_match in ('linked', 'suggested') then (v_item ->> 'item_id')::uuid end;
    -- Only ever the person's own claim.
    if v_item_id is null or not exists (
         select 1 from public.claims c where c.item_id = v_item_id and c.claimed_by = p_user) then
      v_item_id := null;
      v_match := 'none';
    end if;

    select * into v_existing
    from public.tracked_order_items oi
    where oi.order_id = v_order.id and lower(oi.name) = lower(v_name)
    limit 1;

    if v_existing.id is null then
      insert into public.tracked_order_items (order_id, user_id, name, price, quantity, item_id, match)
      values (
        v_order.id, p_user, v_name,
        case when (v_item ->> 'price') ~ '^[0-9]{1,8}(\.[0-9]+)?$' then round((v_item ->> 'price')::numeric, 2) end,
        least(greatest(coalesce(case when (v_item ->> 'quantity') ~ '^[0-9]{1,2}$' then (v_item ->> 'quantity')::integer end, 1), 1), 99),
        v_item_id, v_match);
      if v_match = 'suggested' then
        v_suggested := v_suggested + 1;
      end if;
    elsif v_existing.match = 'none' and v_match in ('linked', 'suggested') then
      update public.tracked_order_items set item_id = v_item_id, match = v_match where id = v_existing.id;
      if v_match = 'suggested' then
        v_suggested := v_suggested + 1;
      end if;
    end if;
  end loop;

  -- Move every gift linked to this order along with it.
  v_stage := public.order_claim_stage(v_order.status);
  if v_stage is not null then
    for v_row in
      select oi.item_id, i.name, c.stage
      from public.tracked_order_items oi
      join public.claims c on c.item_id = oi.item_id and c.claimed_by = p_user
      join public.items i on i.id = oi.item_id
      where oi.order_id = v_order.id and oi.match = 'linked'
    loop
      if v_row.stage = 'reserved' or (v_row.stage = 'bought' and v_stage = 'delivered') then
        perform public.advance_claim_from_order(p_user, v_row.item_id, v_stage);
        if v_row.stage = 'reserved' then
          v_linked := v_linked || v_row.name;
        end if;
      end if;
    end loop;
  end if;

  update public.order_forwarding set last_email_at = now() where user_id = p_user;
  delete from public.tracked_orders o where o.user_id = p_user and o.updated_at < now() - interval '120 days';

  -- One push per email: a gift just marked bought, or an order to look at.
  begin
    if cardinality(v_linked) > 0 then
      perform public.send_push(
        array[p_user],
        'order_tracking',
        public.push_clip(case when cardinality(v_linked) = 1
                              then v_linked[1] || ' marked bought'
                              else cardinality(v_linked) || ' gifts marked bought' end),
        public.push_clip('From your ' || v_retailer || ' order. Other givers now see it as bought.'),
        jsonb_build_object('eventType', 'order_tracking', 'orderId', v_order.id));
    elsif v_suggested > 0 then
      perform public.send_push(
        array[p_user],
        'order_tracking',
        'Is this order a gift?',
        public.push_clip('Your ' || v_retailer || ' order may include a gift you reserved. Tap to check.'),
        jsonb_build_object('eventType', 'order_tracking', 'orderId', v_order.id));
    end if;
  exception when others then
    raise warning 'record_tracked_order: push failed: %', sqlerrm;
  end;

  return jsonb_build_object('order_id', v_order.id, 'linked', to_jsonb(v_linked), 'suggested', v_suggested);
end;
$$;

-- The secret the Cloudflare Email Worker sends, kept in Vault as
-- 'inbound_email_secret' (the Edge Function's INBOUND_EMAIL_SECRET, when
-- set, is used instead). Null when neither is set: then every email is
-- refused.
create or replace function public.inbound_email_secret()
returns text
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_secret text;
begin
  select s.decrypted_secret into v_secret
  from vault.decrypted_secrets s
  where s.name = 'inbound_email_secret'
  limit 1;
  return v_secret;
exception when others then
  return null;
end;
$$;

revoke all on function public.order_email_context(text), public.record_gmail_forwarding_code(text, text),
  public.record_tracked_order(uuid, jsonb), public.order_status_rank(text), public.order_claim_stage(text),
  public.order_date(text), public.inbound_email_secret()
  from public, anon, authenticated;
grant execute on function public.order_email_context(text), public.record_gmail_forwarding_code(text, text),
  public.record_tracked_order(uuid, jsonb), public.inbound_email_secret()
  to service_role;

commit;
