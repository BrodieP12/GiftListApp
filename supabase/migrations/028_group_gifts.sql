-- 028_group_gifts.sql
-- Group gifts, or "chip in" (#73): people giving from a list split an
-- expensive item. Someone starts a group gift on an item, which reserves it
-- for the group; others pledge amounts towards its price and a bar fills up;
-- the organiser buys it, marks it bought, and ticks people off as they settle
-- up. No money moves through the app.
--
-- Privacy: the list's owner never sees any of it. Nothing here can be read
-- directly; the functions below only answer people giving from the list
-- (members who aren't its owner). People who chipped in see who pledged
-- what; other givers see the total.
--
-- Each group gift has its own chat ('gift' conversations): the organiser and
-- everyone who chips in are added to it. Nobody can add anyone else, so the
-- owner can't be brought in.
--
-- Pushes: 'group_gift_started' to the list's other givers, and
-- 'group_gift_bought' / 'group_gift_cancelled' to people who chipped in.
--
-- Undo: supabase/rollbacks/028_rollback.sql

begin;

-- Someone giving from a list: a member who isn't its owner.
create or replace function public.is_list_giver(p_list_id uuid, p_user_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select p_user_id is not null and exists (
    select 1
    from public.list_members m
    join public.lists l on l.id = m.list_id
    where m.list_id = p_list_id
      and m.user_id = p_user_id
      and m.role = 'member'
      and l.owner_id is distinct from p_user_id
  )
$$;
revoke all on function public.is_list_giver(uuid, uuid) from public, anon, authenticated;

create table if not exists public.group_gifts (
  id uuid primary key default gen_random_uuid(),
  item_id uuid not null references public.items (id) on delete cascade,
  list_id uuid not null references public.lists (id) on delete cascade,
  organiser_id uuid not null references public.profiles (id) on delete cascade,
  target numeric(10, 2) not null,
  status text not null default 'open',
  conversation_id uuid references public.conversations (id) on delete set null,
  created_at timestamptz not null default now(),
  bought_at timestamptz,
  closed_at timestamptz,
  constraint group_gifts_target_check check (target > 0 and target <= 100000),
  constraint group_gifts_status_check check (status in ('open', 'bought', 'cancelled'))
);
create unique index if not exists group_gifts_one_per_item
  on public.group_gifts (item_id) where status <> 'cancelled';
create index if not exists group_gifts_list on public.group_gifts (list_id);
alter table public.group_gifts enable row level security;
revoke all on public.group_gifts from anon, authenticated;

create table if not exists public.group_gift_pledges (
  gift_id uuid not null references public.group_gifts (id) on delete cascade,
  user_id uuid not null references public.profiles (id) on delete cascade,
  amount numeric(10, 2) not null,
  paid_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (gift_id, user_id),
  constraint group_gift_pledges_amount_check check (amount > 0 and amount <= 100000)
);
alter table public.group_gift_pledges enable row level security;
revoke all on public.group_gift_pledges from anon, authenticated;

-- Group gift chats.
alter table public.conversations drop constraint if exists conversations_kind_check;
alter table public.conversations add constraint conversations_kind_check
  check (kind in ('direct', 'group', 'list', 'gift'));

-- Who may send to a conversation: as in 025, and in a group gift's chat only
-- while still giving from its list.
create or replace function public.can_message(p_conversation_id uuid)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select auth.uid() is not null
    and exists (
      select 1 from public.conversation_participants me
      where me.conversation_id = p_conversation_id and me.user_id = auth.uid()
    )
    and coalesce((
      select case c.kind
        when 'group' then true
        when 'gift' then exists (
          select 1 from public.group_gifts g
          where g.conversation_id = c.id and public.is_list_giver(g.list_id, auth.uid())
        )
        when 'list' then exists (
          select 1
          from public.list_members m
          join public.lists l on l.id = m.list_id
          where m.list_id = c.list_id
            and m.user_id = auth.uid()
            and m.role = 'member'
            and l.owner_id is distinct from auth.uid()
        )
        else not exists (
          select 1 from public.conversation_participants other
          where other.conversation_id = p_conversation_id
            and other.user_id <> auth.uid()
            and not public.are_friends(auth.uid(), other.user_id)
        )
      end
      from public.conversations c
      where c.id = p_conversation_id
    ), false);
$$;


-- As in 025, with group gift chats titled by their name.
create or replace function public.push_on_message()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_recipients uuid[];
  v_conv record;
  v_sender text;
  v_body text;
begin
  select array_agg(cp.user_id)
  into v_recipients
  from public.conversation_participants cp
  where cp.conversation_id = new.conversation_id
    and cp.user_id is distinct from new.sender_id;

  if v_recipients is null then
    return null;
  end if;

  select c.kind, c.title, l.title as list_title
  into v_conv
  from public.conversations c
  left join public.lists l on l.id = c.list_id
  where c.id = new.conversation_id;

  v_sender := public.push_display_name(new.sender_id);
  v_body := coalesce(nullif(public.push_clip(new.content), ''), 'Sent you a message');

  perform public.send_push(
    v_recipients,
    'new_message',
    case coalesce(v_conv.kind, 'direct')
      when 'group' then public.push_clip(coalesce(v_conv.title, 'Group chat'))
      when 'gift' then public.push_clip(coalesce(v_conv.title, 'Group gift'))
      when 'list' then public.push_clip(coalesce(v_conv.list_title, 'A list') || ' · givers')
      else 'Message from ' || v_sender
    end,
    case coalesce(v_conv.kind, 'direct')
      when 'direct' then v_body
      else public.push_clip(v_sender || ': ' || v_body)
    end,
    jsonb_build_object('eventType', 'new_message', 'conversationId', new.conversation_id)
  );
  return null;
exception when others then
  raise warning 'push_on_message: %', sqlerrm;
  return null;
end;
$$;


-- A first name for pushes, else the username.
create or replace function public.push_first_name(p_user uuid)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(
    (select nullif(trim(p.given_name), '') from public.profiles p where p.id = p_user),
    public.push_display_name(p_user))
$$;
revoke all on function public.push_first_name(uuid) from public, anon, authenticated;

-- Money as "80" or "80.50" for pushes.
create or replace function public.push_money(p_amount numeric)
returns text
language sql
immutable
set search_path = ''
as $$
  select '$' || case when p_amount = trunc(p_amount) then to_char(p_amount, 'FM999999990')
                     else to_char(p_amount, 'FM999999990.00') end
$$;

-- An open or bought group gift the caller may see, or an error.
create or replace function public.visible_group_gift(p_gift_id uuid)
returns public.group_gifts
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  g public.group_gifts;
begin
  select * into g from public.group_gifts where id = p_gift_id;
  if g.id is null or not public.is_list_giver(g.list_id, auth.uid()) then
    raise exception 'Group gift not found' using errcode = '42501';
  end if;
  return g;
end;
$$;
revoke all on function public.visible_group_gift(uuid) from public, anon, authenticated;

-- Starts a group gift on an item: reserves it for the group, opens its chat,
-- and tells the list's other givers. Returns the group gift.
create or replace function public.start_group_gift(p_item_id uuid, p_target numeric, p_amount numeric default null)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_item record;
  v_claimer uuid;
  v_conv uuid;
  v_gift uuid;
  v_name text;
begin
  select i.id, i.name, i.list_id, l.owner_id, l.title as list_title
  into v_item
  from public.items i join public.lists l on l.id = i.list_id
  where i.id = p_item_id;
  if v_item.id is null or not public.is_list_giver(v_item.list_id, auth.uid()) then
    raise exception 'Only people giving from this list can start a group gift' using errcode = '42501';
  end if;
  if p_target is null or p_target <= 0 or p_target > 100000 then
    raise exception 'Set how much it costs' using errcode = '22023';
  end if;
  if exists (select 1 from public.group_gifts g where g.item_id = p_item_id and g.status <> 'cancelled') then
    raise exception 'There is already a group gift for this' using errcode = '23505';
  end if;

  select c.claimed_by into v_claimer from public.claims c where c.item_id = p_item_id;
  if v_claimer is not null and v_claimer <> auth.uid() then
    raise exception 'Someone has already reserved this' using errcode = '23505';
  end if;
  if v_claimer is null then
    insert into public.claims (item_id, list_id, claimed_by, list_owner_id)
    values (p_item_id, v_item.list_id, auth.uid(), v_item.owner_id);
  end if;
  -- The group's reservation is never released for being slow.
  update public.claims set auto_release = false where item_id = p_item_id;

  v_name := nullif(btrim(left(btrim(coalesce(v_item.name, '')), 45)), '');
  insert into public.conversations (kind, title, created_by)
  values ('gift', coalesce(v_name || ' · group gift', 'Group gift'), auth.uid())
  returning id into v_conv;
  insert into public.conversation_participants (conversation_id, user_id, added_by)
  values (v_conv, auth.uid(), auth.uid());

  insert into public.group_gifts (item_id, list_id, organiser_id, target, conversation_id)
  values (p_item_id, v_item.list_id, auth.uid(), round(p_target, 2), v_conv)
  returning id into v_gift;

  if coalesce(p_amount, 0) > 0 then
    insert into public.group_gift_pledges (gift_id, user_id, amount)
    values (v_gift, auth.uid(), round(p_amount, 2));
  end if;

  begin
    perform public.send_push(
      array(
        select m.user_id from public.list_members m
        where m.list_id = v_item.list_id and m.role = 'member'
          and m.user_id <> auth.uid() and m.user_id is distinct from v_item.owner_id
      ),
      'group_gift_started',
      public.push_clip('Group gift: ' || coalesce(v_item.name, 'an item')),
      public.push_clip(public.push_first_name(auth.uid()) || ' started one on ' || coalesce(v_item.list_title, 'a list') || '. Chip in?'),
      jsonb_build_object('eventType', 'group_gift_started', 'listId', v_item.list_id,
                         'ownerId', v_item.owner_id, 'itemId', p_item_id)
    );
  exception when others then
    raise warning 'start_group_gift: push failed: %', sqlerrm;
  end;
  return v_gift;
end;
$$;

-- Pledges `p_amount` (or changes it); null or 0 takes the pledge back.
-- Chipping in adds you to the group gift's chat.
create or replace function public.pledge_group_gift(p_gift_id uuid, p_amount numeric)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  g public.group_gifts := public.visible_group_gift(p_gift_id);
begin
  if g.status <> 'open' then
    raise exception 'This group gift is closed' using errcode = '22023';
  end if;
  if coalesce(p_amount, 0) <= 0 then
    delete from public.group_gift_pledges where gift_id = p_gift_id and user_id = auth.uid();
    return;
  end if;
  if p_amount > 100000 then
    raise exception 'That amount is too big' using errcode = '22023';
  end if;
  insert into public.group_gift_pledges (gift_id, user_id, amount)
  values (p_gift_id, auth.uid(), round(p_amount, 2))
  on conflict (gift_id, user_id) do update set amount = excluded.amount, updated_at = now();
  if g.conversation_id is not null then
    insert into public.conversation_participants (conversation_id, user_id, added_by)
    values (g.conversation_id, auth.uid(), auth.uid())
    on conflict do nothing;
  end if;
end;
$$;

-- The organiser's own group gift, still open, or an error.
create or replace function public.my_open_group_gift(p_gift_id uuid)
returns public.group_gifts
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  g public.group_gifts := public.visible_group_gift(p_gift_id);
begin
  if g.organiser_id <> auth.uid() then
    raise exception 'Only the organiser can do that' using errcode = '42501';
  end if;
  if g.status <> 'open' then
    raise exception 'This group gift is closed' using errcode = '22023';
  end if;
  return g;
end;
$$;
revoke all on function public.my_open_group_gift(uuid) from public, anon, authenticated;

create or replace function public.set_group_gift_target(p_gift_id uuid, p_target numeric)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  g public.group_gifts := public.my_open_group_gift(p_gift_id);
begin
  if p_target is null or p_target <= 0 or p_target > 100000 then
    raise exception 'Set how much it costs' using errcode = '22023';
  end if;
  update public.group_gifts set target = round(p_target, 2) where id = g.id;
end;
$$;

-- The organiser bought it: the reservation becomes Bought, and everyone who
-- chipped in is told what they owe.
create or replace function public.mark_group_gift_bought(p_gift_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  g public.group_gifts := public.my_open_group_gift(p_gift_id);
  v_item text;
  v_me text := public.push_first_name(auth.uid());
  p record;
begin
  update public.group_gifts set status = 'bought', bought_at = now(), closed_at = now() where id = g.id;
  update public.claims
  set stage = 'bought', bought_at = coalesce(bought_at, now())
  where item_id = g.item_id and claimed_by = g.organiser_id and stage = 'reserved';
  -- The organiser has paid their share.
  update public.group_gift_pledges set paid_at = coalesce(paid_at, now())
  where gift_id = g.id and user_id = g.organiser_id;

  select i.name into v_item from public.items i where i.id = g.item_id;
  for p in
    select gp.user_id, gp.amount from public.group_gift_pledges gp
    where gp.gift_id = g.id and gp.user_id <> g.organiser_id
  loop
    begin
      perform public.send_push(
        array[p.user_id],
        'group_gift_bought',
        public.push_clip(v_me || ' bought the ' || coalesce(v_item, 'gift')),
        public.push_clip('You pledged ' || public.push_money(p.amount) || ', so settle up with ' || v_me || '.'),
        jsonb_build_object('eventType', 'group_gift_bought', 'listId', g.list_id,
                           'ownerId', (select l.owner_id from public.lists l where l.id = g.list_id), 'itemId', g.item_id)
      );
    exception when others then
      raise warning 'mark_group_gift_bought: push failed: %', sqlerrm;
    end;
  end loop;
end;
$$;

-- Calls it off: the item is free again and everyone who chipped in is told.
create or replace function public.cancel_group_gift(p_gift_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  g public.group_gifts := public.my_open_group_gift(p_gift_id);
  v_item text;
  v_to uuid[];
begin
  update public.group_gifts set status = 'cancelled', closed_at = now() where id = g.id;
  delete from public.claims where item_id = g.item_id and claimed_by = g.organiser_id and stage = 'reserved';

  select i.name into v_item from public.items i where i.id = g.item_id;
  select array_agg(gp.user_id) into v_to from public.group_gift_pledges gp
  where gp.gift_id = g.id and gp.user_id <> g.organiser_id;
  if v_to is not null then
    begin
      perform public.send_push(
        v_to,
        'group_gift_cancelled',
        'Group gift called off',
        public.push_clip(public.push_first_name(auth.uid()) || ' called off the group gift for the ' || coalesce(v_item, 'item') || '. Nothing to pay.'),
        jsonb_build_object('eventType', 'group_gift_cancelled', 'listId', g.list_id,
                           'ownerId', (select l.owner_id from public.lists l where l.id = g.list_id), 'itemId', g.item_id)
      );
    exception when others then
      raise warning 'cancel_group_gift: push failed: %', sqlerrm;
    end;
  end if;
end;
$$;

-- The organiser ticks someone off as paid (or not).
create or replace function public.set_pledge_paid(p_gift_id uuid, p_user_id uuid, p_paid boolean)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  g public.group_gifts := public.visible_group_gift(p_gift_id);
begin
  if g.organiser_id <> auth.uid() then
    raise exception 'Only the organiser can do that' using errcode = '42501';
  end if;
  update public.group_gift_pledges
  set paid_at = case when p_paid then coalesce(paid_at, now()) end
  where gift_id = g.id and user_id = p_user_id;
  if not found then
    raise exception 'They haven''t chipped in' using errcode = '22023';
  end if;
end;
$$;

-- The open and bought group gifts on a list, for people giving from it. The
-- owner gets nothing. conversation_id only for people in its chat.
create or replace function public.group_gifts_for_list(p_list_id uuid)
returns table (
  gift_id uuid, item_id uuid, organiser_id uuid, organiser_name text,
  target numeric, pledged numeric, pledge_count int, status text,
  my_amount numeric, my_paid_at timestamptz, conversation_id uuid
)
language sql
stable
security definer
set search_path = ''
as $$
  select g.id, g.item_id, g.organiser_id, public.push_first_name(g.organiser_id),
         g.target,
         coalesce((select sum(p.amount) from public.group_gift_pledges p where p.gift_id = g.id), 0),
         (select count(*)::int from public.group_gift_pledges p where p.gift_id = g.id),
         g.status,
         mine.amount, mine.paid_at,
         case when exists (
           select 1 from public.conversation_participants cp
           where cp.conversation_id = g.conversation_id and cp.user_id = auth.uid()
         ) then g.conversation_id end
  from public.group_gifts g
  left join public.group_gift_pledges mine on mine.gift_id = g.id and mine.user_id = auth.uid()
  where g.list_id = p_list_id
    and g.status <> 'cancelled'
    and public.is_list_giver(p_list_id, auth.uid())
  order by g.created_at
$$;

-- Who pledged what: for the organiser and people who chipped in.
create or replace function public.group_gift_pledges_for(p_gift_id uuid)
returns table (user_id uuid, name text, amount numeric, paid_at timestamptz)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  g public.group_gifts := public.visible_group_gift(p_gift_id);
begin
  if g.organiser_id <> auth.uid()
     and not exists (select 1 from public.group_gift_pledges p where p.gift_id = g.id and p.user_id = auth.uid()) then
    return;
  end if;
  return query
    select p.user_id, public.push_first_name(p.user_id), p.amount, p.paid_at
    from public.group_gift_pledges p
    where p.gift_id = g.id
    order by p.created_at;
end;
$$;

-- Someone who leaves a list leaves its group gifts: their pledges on open
-- ones go, their open group gifts are called off, and they leave the chats.
create or replace function public.leave_group_gifts_of_departed_member()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  delete from public.group_gift_pledges p
  using public.group_gifts g
  where p.gift_id = g.id and g.list_id = old.list_id and g.status = 'open' and p.user_id = old.user_id;
  update public.group_gifts set status = 'cancelled', closed_at = now()
  where list_id = old.list_id and organiser_id = old.user_id and status = 'open';
  delete from public.conversation_participants cp
  using public.group_gifts g
  where cp.conversation_id = g.conversation_id and g.list_id = old.list_id and cp.user_id = old.user_id;
  return null;
end;
$$;
drop trigger if exists leave_group_gifts_of_departed_member on public.list_members;
create trigger leave_group_gifts_of_departed_member
  after delete on public.list_members
  for each row execute function public.leave_group_gifts_of_departed_member();

-- If the group's reservation goes (released in the app), the group gift is off.
create or replace function public.cancel_group_gift_without_claim()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.group_gifts set status = 'cancelled', closed_at = now()
  where item_id = old.item_id and organiser_id = old.claimed_by and status = 'open';
  return null;
end;
$$;
drop trigger if exists cancel_group_gift_without_claim on public.claims;
create trigger cancel_group_gift_without_claim
  after delete on public.claims
  for each row execute function public.cancel_group_gift_without_claim();

revoke all on function public.start_group_gift(uuid, numeric, numeric) from public, anon;
revoke all on function public.pledge_group_gift(uuid, numeric) from public, anon;
revoke all on function public.set_group_gift_target(uuid, numeric) from public, anon;
revoke all on function public.mark_group_gift_bought(uuid) from public, anon;
revoke all on function public.cancel_group_gift(uuid) from public, anon;
revoke all on function public.set_pledge_paid(uuid, uuid, boolean) from public, anon;
revoke all on function public.group_gifts_for_list(uuid) from public, anon;
revoke all on function public.group_gift_pledges_for(uuid) from public, anon;
grant execute on function public.start_group_gift(uuid, numeric, numeric) to authenticated;
grant execute on function public.pledge_group_gift(uuid, numeric) to authenticated;
grant execute on function public.set_group_gift_target(uuid, numeric) to authenticated;
grant execute on function public.mark_group_gift_bought(uuid) to authenticated;
grant execute on function public.cancel_group_gift(uuid) to authenticated;
grant execute on function public.set_pledge_paid(uuid, uuid, boolean) to authenticated;
grant execute on function public.group_gifts_for_list(uuid) to authenticated;
grant execute on function public.group_gift_pledges_for(uuid) to authenticated;

commit;
