-- 027_thank_yous.sql
-- Thank-you tracker (#18): once a list's occasion has passed, its owner can
-- see who gave what, tick off thank-yous and send one.
--
-- Until the day, claims stay hidden from the owner exactly as before (the
-- claims table's RLS doesn't change). get_gift_givers() is the only way in,
-- and only for the owner, only once the most recent occasion has come, and
-- only for gifts claimed by that day: something claimed afterwards is for
-- next year's birthday and stays a surprise.
--
-- - last_occasion_date(): the most recent time an occasion fell, up to today.
-- - gift_thanks: one row per thanked gift: a list item (with its giver) or a
--   gift that wasn't on the list (a name and who it was from). Only the owner
--   can read or change their rows; items' rows are written by the functions
--   below so the giver always matches the claim.
-- - set_gift_thanked(): tick or untick a list item.
-- - send_thank_you(): tick it and send the giver a message: into their chat
--   if they are friends, otherwise as a "thank_you" notification.

begin;

create or replace function public.last_occasion_date(p_date date, p_repeats boolean, p_today date default current_date)
returns date
language plpgsql
immutable
set search_path = ''
as $$
declare
  v_year int;
  v_last date;
begin
  if p_date is null then
    return null;
  end if;
  if not coalesce(p_repeats, false) then
    return case when p_date <= p_today then p_date end;
  end if;
  v_year := extract(year from p_today)::int;
  loop
    begin
      v_last := make_date(v_year, extract(month from p_date)::int, extract(day from p_date)::int);
    exception when others then
      v_last := make_date(v_year, 2, 28);
    end;
    exit when v_last <= p_today;
    v_year := v_year - 1;
  end loop;
  -- A yearly occasion that started this year hasn't happened before its first date.
  return case when v_last >= p_date then v_last end;
end;
$$;
grant execute on function public.last_occasion_date(date, boolean, date) to authenticated;

create table if not exists public.gift_thanks (
  id uuid primary key default gen_random_uuid(),
  list_id uuid not null references public.lists (id) on delete cascade,
  owner_id uuid not null references public.profiles (id) on delete cascade,
  -- Which occasion the gift was for, so next year's start afresh.
  occasion_on date not null,
  -- A gift from the list, with who claimed it...
  item_id uuid references public.items (id) on delete cascade,
  giver_id uuid references public.profiles (id) on delete set null,
  -- ...or one that wasn't on it.
  description text,
  giver_name text,
  thanked_at timestamptz,
  message text,
  created_at timestamptz not null default now(),
  constraint gift_thanks_kind_check check (
    (item_id is not null and description is null)
    or (item_id is null and char_length(trim(coalesce(description, ''))) between 1 and 120
        and char_length(trim(coalesce(giver_name, ''))) between 1 and 80)
  ),
  constraint gift_thanks_message_check check (message is null or char_length(message) <= 1000)
);
create unique index if not exists gift_thanks_one_per_item
  on public.gift_thanks (list_id, item_id, occasion_on) where item_id is not null;

alter table public.gift_thanks enable row level security;
drop policy if exists "Owners see their thank-yous" on public.gift_thanks;
create policy "Owners see their thank-yous" on public.gift_thanks
  for select using (owner_id = auth.uid());
-- Owners add, change and remove gifts that weren't on the list themselves.
drop policy if exists "Owners add other gifts" on public.gift_thanks;
create policy "Owners add other gifts" on public.gift_thanks
  for insert with check (
    owner_id = auth.uid() and item_id is null and giver_id is null
    and exists (select 1 from public.lists l where l.id = list_id and l.owner_id = auth.uid())
  );
drop policy if exists "Owners change other gifts" on public.gift_thanks;
create policy "Owners change other gifts" on public.gift_thanks
  for update using (owner_id = auth.uid() and item_id is null)
  with check (owner_id = auth.uid() and item_id is null and giver_id is null);
drop policy if exists "Owners remove other gifts" on public.gift_thanks;
create policy "Owners remove other gifts" on public.gift_thanks
  for delete using (owner_id = auth.uid() and item_id is null);
grant select, insert, update, delete on public.gift_thanks to authenticated;

-- The list's most recent occasion, if the caller owns it and it has come.
create or replace function public.revealed_occasion(p_list_id uuid)
returns date
language sql
stable
security definer
set search_path = ''
as $$
  select public.last_occasion_date(l.occasion_date, l.occasion_repeats, current_date)
  from public.lists l
  where l.id = p_list_id and l.owner_id = auth.uid()
$$;
revoke all on function public.revealed_occasion(uuid) from public, anon, authenticated;

-- Who gave what, for the owner, once the day has come.
create or replace function public.get_gift_givers(p_list_id uuid)
returns table (
  item_id uuid, item_name text, image_uri text,
  giver_id uuid, giver_name text,
  occasion_on date, thanked_at timestamptz, message text
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_on date := public.revealed_occasion(p_list_id);
begin
  if v_on is null then
    raise exception 'Gifts are shown after the day' using errcode = '42501';
  end if;
  return query
    select i.id, i.name, i.image_uri,
           c.claimed_by,
           coalesce(nullif(trim(p.given_name), ''), p.display_name),
           v_on, t.thanked_at, t.message
    from public.claims c
    join public.items i on i.id = c.item_id
    left join public.profiles p on p.id = c.claimed_by
    left join public.gift_thanks t
      on t.list_id = p_list_id and t.item_id = i.id and t.occasion_on = v_on
    where i.list_id = p_list_id
      and c.claimed_at < v_on + 1
    order by i.name;
end;
$$;
revoke all on function public.get_gift_givers(uuid) from public, anon;
grant execute on function public.get_gift_givers(uuid) to authenticated;

-- The claimer of a revealed gift, or an error.
create or replace function public.revealed_giver(p_list_id uuid, p_item_id uuid, out o_on date, out o_giver uuid, out o_item text)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  o_on := public.revealed_occasion(p_list_id);
  if o_on is null then
    raise exception 'Gifts are shown after the day' using errcode = '42501';
  end if;
  select c.claimed_by, i.name into o_giver, o_item
  from public.claims c join public.items i on i.id = c.item_id
  where c.item_id = p_item_id and i.list_id = p_list_id and c.claimed_at < o_on + 1;
  if o_giver is null then
    raise exception 'Nobody gave that gift' using errcode = '42501';
  end if;
end;
$$;
revoke all on function public.revealed_giver(uuid, uuid) from public, anon, authenticated;

create or replace function public.set_gift_thanked(p_list_id uuid, p_item_id uuid, p_thanked boolean)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  g record;
begin
  select * into g from public.revealed_giver(p_list_id, p_item_id);
  insert into public.gift_thanks (list_id, owner_id, occasion_on, item_id, giver_id, thanked_at)
  values (p_list_id, auth.uid(), g.o_on, p_item_id, g.o_giver, case when p_thanked then now() end)
  on conflict (list_id, item_id, occasion_on) where item_id is not null
  do update set thanked_at = case when p_thanked then coalesce(public.gift_thanks.thanked_at, now()) end,
                message = case when p_thanked then public.gift_thanks.message end;
end;
$$;
revoke all on function public.set_gift_thanked(uuid, uuid, boolean) from public, anon;
grant execute on function public.set_gift_thanked(uuid, uuid, boolean) to authenticated;

-- Ticks the gift and sends the giver the message. Returns the chat it went
-- into, or null when it went as a notification.
create or replace function public.send_thank_you(p_list_id uuid, p_item_id uuid, p_message text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  g record;
  v_text text := nullif(trim(coalesce(p_message, '')), '');
  v_conv uuid;
  v_me text;
begin
  if v_text is null then
    raise exception 'Write a message, or just mark it as thanked';
  end if;
  if char_length(v_text) > 1000 then
    raise exception 'That message is too long';
  end if;
  select * into g from public.revealed_giver(p_list_id, p_item_id);

  insert into public.gift_thanks (list_id, owner_id, occasion_on, item_id, giver_id, thanked_at, message)
  values (p_list_id, auth.uid(), g.o_on, p_item_id, g.o_giver, now(), v_text)
  on conflict (list_id, item_id, occasion_on) where item_id is not null
  do update set thanked_at = now(), message = excluded.message;

  if public.are_friends(auth.uid(), g.o_giver) then
    v_conv := public.create_conversation(g.o_giver);
    -- The chat's own push tells them.
    insert into public.messages (conversation_id, sender_id, content)
    values (v_conv, auth.uid(), v_text);
    return v_conv;
  end if;

  v_me := coalesce(
    (select nullif(trim(p.given_name), '') from public.profiles p where p.id = auth.uid()),
    public.push_display_name(auth.uid()));
  begin
    perform public.send_push(
      array[g.o_giver],
      'thank_you',
      public.push_clip(v_me || ' says thank you'),
      public.push_clip(v_text),
      jsonb_build_object('eventType', 'thank_you', 'itemName', g.o_item)
    );
  exception when others then
    raise warning 'send_thank_you: push failed: %', sqlerrm;
  end;
  return null;
end;
$$;
revoke all on function public.send_thank_you(uuid, uuid, text) from public, anon;
grant execute on function public.send_thank_you(uuid, uuid, text) to authenticated;

commit;
