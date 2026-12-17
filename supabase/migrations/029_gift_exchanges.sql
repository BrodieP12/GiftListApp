-- 029_gift_exchanges.sql
-- Secret Santa, or gift exchanges (#66). Someone starts an exchange with a
-- name, a budget and a gift day; people join with its 7-character code (the
-- same box as list codes); the organiser can set pairs who mustn't draw each
-- other (couples), then draws names. The server draws: nobody, not even the
-- organiser, can see who anyone else got. Each person can leave a short
-- note ("Likes coffee, size M") for whoever draws them.
--
-- Each exchange has a group chat ('exchange' conversations) of everyone in it.
-- Push: 'exchange_drawn' to everyone when names are drawn.
--
-- Nothing here is readable directly; everything goes through the functions
-- below.
--
-- Undo: supabase/rollbacks/029_rollback.sql

begin;

create table if not exists public.gift_exchanges (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  budget numeric(10, 2),
  gift_date date,
  organiser_id uuid not null references public.profiles (id) on delete cascade,
  code text not null unique,
  status text not null default 'open',
  conversation_id uuid references public.conversations (id) on delete set null,
  created_at timestamptz not null default now(),
  drawn_at timestamptz,
  constraint gift_exchanges_name_check check (char_length(btrim(name)) between 1 and 60),
  constraint gift_exchanges_budget_check check (budget is null or (budget > 0 and budget <= 100000)),
  constraint gift_exchanges_status_check check (status in ('open', 'drawn')),
  constraint gift_exchanges_code_check check (code ~ '^[A-Z0-9]{7}$')
);

create table if not exists public.exchange_members (
  exchange_id uuid not null references public.gift_exchanges (id) on delete cascade,
  user_id uuid not null references public.profiles (id) on delete cascade,
  wish text,
  joined_at timestamptz not null default now(),
  primary key (exchange_id, user_id),
  constraint exchange_members_wish_check check (wish is null or char_length(wish) <= 300)
);
create index if not exists exchange_members_user on public.exchange_members (user_id);

-- Pairs who mustn't draw each other, either way round (user_a < user_b).
create table if not exists public.exchange_exclusions (
  exchange_id uuid not null references public.gift_exchanges (id) on delete cascade,
  user_a uuid not null references public.profiles (id) on delete cascade,
  user_b uuid not null references public.profiles (id) on delete cascade,
  primary key (exchange_id, user_a, user_b),
  constraint exchange_exclusions_order_check check (user_a < user_b)
);

create table if not exists public.exchange_matches (
  exchange_id uuid not null references public.gift_exchanges (id) on delete cascade,
  giver_id uuid not null references public.profiles (id) on delete cascade,
  receiver_id uuid not null references public.profiles (id) on delete cascade,
  primary key (exchange_id, giver_id),
  unique (exchange_id, receiver_id),
  constraint exchange_matches_self_check check (giver_id <> receiver_id)
);

alter table public.gift_exchanges enable row level security;
alter table public.exchange_members enable row level security;
alter table public.exchange_exclusions enable row level security;
alter table public.exchange_matches enable row level security;
revoke all on public.gift_exchanges, public.exchange_members, public.exchange_exclusions, public.exchange_matches
  from anon, authenticated;

-- Exchange chats.
alter table public.conversations drop constraint if exists conversations_kind_check;
alter table public.conversations add constraint conversations_kind_check
  check (kind in ('direct', 'group', 'list', 'gift', 'exchange'));

-- Who may send to a conversation: as in 028, and in an exchange's chat only
-- while in the exchange.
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
        when 'exchange' then exists (
          select 1 from public.gift_exchanges x
          join public.exchange_members em on em.exchange_id = x.id
          where x.conversation_id = c.id and em.user_id = auth.uid()
        )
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


-- As in 028, with exchange chats titled by the exchange's name.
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
      when 'exchange' then public.push_clip(coalesce(v_conv.title, 'Gift exchange'))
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


-- A random, unused 7-character code (A-Z, 0-9), unused by lists too.
create or replace function public.generate_exchange_code()
returns text
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  alphabet constant text := 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
  bytes bytea;
  v_code text;
begin
  loop
    bytes := decode(md5(gen_random_uuid()::text || clock_timestamp()::text), 'hex');
    v_code := '';
    for i in 0..6 loop
      v_code := v_code || substr(alphabet, (get_byte(bytes, i) % 36) + 1, 1);
    end loop;
    exit when not exists (select 1 from public.gift_exchanges where code = v_code)
          and not exists (select 1 from public.lists where share_code = v_code);
  end loop;
  return v_code;
end;
$$;
revoke all on function public.generate_exchange_code() from public, anon, authenticated;

-- The exchange, if the caller is in it; else an error.
create or replace function public.my_exchange(p_exchange_id uuid)
returns public.gift_exchanges
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  x public.gift_exchanges;
begin
  select * into x from public.gift_exchanges where id = p_exchange_id;
  if x.id is null or not exists (
    select 1 from public.exchange_members m where m.exchange_id = x.id and m.user_id = auth.uid()
  ) then
    raise exception 'Gift exchange not found' using errcode = '42501';
  end if;
  return x;
end;
$$;
revoke all on function public.my_exchange(uuid) from public, anon, authenticated;

-- The exchange, if the caller organises it and names aren't drawn yet.
create or replace function public.my_open_exchange(p_exchange_id uuid)
returns public.gift_exchanges
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  x public.gift_exchanges := public.my_exchange(p_exchange_id);
begin
  if x.organiser_id <> auth.uid() then
    raise exception 'Only the organiser can do that' using errcode = '42501';
  end if;
  if x.status <> 'open' then
    raise exception 'Names have already been drawn' using errcode = '22023';
  end if;
  return x;
end;
$$;
revoke all on function public.my_open_exchange(uuid) from public, anon, authenticated;

-- Starts an exchange, with its chat, and returns it.
create or replace function public.create_exchange(p_name text, p_budget numeric default null, p_gift_date date default null)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_name text := nullif(btrim(coalesce(p_name, '')), '');
  v_conv uuid;
  v_id uuid;
begin
  if auth.uid() is null then
    raise exception 'Not signed in' using errcode = '42501';
  end if;
  if v_name is null or char_length(v_name) > 60 then
    raise exception 'Give it a name (up to 60 characters)' using errcode = '22023';
  end if;
  if p_budget is not null and (p_budget <= 0 or p_budget > 100000) then
    raise exception 'Set a budget above zero, or none' using errcode = '22023';
  end if;
  insert into public.conversations (kind, title, created_by)
  values ('exchange', v_name, auth.uid())
  returning id into v_conv;
  insert into public.conversation_participants (conversation_id, user_id, added_by)
  values (v_conv, auth.uid(), auth.uid());
  insert into public.gift_exchanges (name, budget, gift_date, organiser_id, code, conversation_id)
  values (v_name, round(p_budget, 2), p_gift_date, auth.uid(), public.generate_exchange_code(), v_conv)
  returning id into v_id;
  insert into public.exchange_members (exchange_id, user_id) values (v_id, auth.uid());
  return v_id;
end;
$$;

-- Joins the exchange with this code and returns it; null if no exchange has
-- that code (so the app can try it as a list code next).
create or replace function public.join_exchange(p_code text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  x public.gift_exchanges;
begin
  if auth.uid() is null then
    raise exception 'Not signed in' using errcode = '42501';
  end if;
  select * into x from public.gift_exchanges where code = upper(btrim(coalesce(p_code, '')));
  if x.id is null then
    return null;
  end if;
  if exists (select 1 from public.exchange_members m where m.exchange_id = x.id and m.user_id = auth.uid()) then
    return x.id;
  end if;
  if x.status <> 'open' then
    raise exception 'Names have already been drawn for this exchange' using errcode = '22023';
  end if;
  if (select count(*) from public.exchange_members m where m.exchange_id = x.id) >= 50 then
    raise exception 'This exchange is full' using errcode = '22023';
  end if;
  insert into public.exchange_members (exchange_id, user_id) values (x.id, auth.uid());
  if x.conversation_id is not null then
    insert into public.conversation_participants (conversation_id, user_id, added_by)
    values (x.conversation_id, auth.uid(), auth.uid())
    on conflict do nothing;
  end if;
  return x.id;
end;
$$;

-- Leaves an exchange before names are drawn (not the organiser: they delete it).
create or replace function public.leave_exchange(p_exchange_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  x public.gift_exchanges := public.my_exchange(p_exchange_id);
begin
  if x.organiser_id = auth.uid() then
    raise exception 'The organiser can delete the exchange instead' using errcode = '22023';
  end if;
  if x.status <> 'open' then
    raise exception 'Names have already been drawn. Ask the organiser.' using errcode = '22023';
  end if;
  delete from public.exchange_members where exchange_id = x.id and user_id = auth.uid();
  delete from public.exchange_exclusions where exchange_id = x.id and auth.uid() in (user_a, user_b);
  delete from public.conversation_participants where conversation_id = x.conversation_id and user_id = auth.uid();
end;
$$;

-- The organiser removes someone before names are drawn.
create or replace function public.remove_exchange_member(p_exchange_id uuid, p_user_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  x public.gift_exchanges := public.my_open_exchange(p_exchange_id);
begin
  if p_user_id = x.organiser_id then
    raise exception 'The organiser can delete the exchange instead' using errcode = '22023';
  end if;
  delete from public.exchange_members where exchange_id = x.id and user_id = p_user_id;
  delete from public.exchange_exclusions where exchange_id = x.id and p_user_id in (user_a, user_b);
  delete from public.conversation_participants where conversation_id = x.conversation_id and user_id = p_user_id;
end;
$$;

-- The organiser changes the name, budget or day.
create or replace function public.update_exchange(p_exchange_id uuid, p_name text, p_budget numeric, p_gift_date date)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  x public.gift_exchanges := public.my_exchange(p_exchange_id);
  v_name text := nullif(btrim(coalesce(p_name, '')), '');
begin
  if x.organiser_id <> auth.uid() then
    raise exception 'Only the organiser can do that' using errcode = '42501';
  end if;
  if v_name is null or char_length(v_name) > 60 then
    raise exception 'Give it a name (up to 60 characters)' using errcode = '22023';
  end if;
  if p_budget is not null and (p_budget <= 0 or p_budget > 100000) then
    raise exception 'Set a budget above zero, or none' using errcode = '22023';
  end if;
  update public.gift_exchanges set name = v_name, budget = round(p_budget, 2), gift_date = p_gift_date where id = x.id;
  update public.conversations set title = v_name where id = x.conversation_id;
end;
$$;

-- Your note for whoever draws you.
create or replace function public.set_exchange_wish(p_exchange_id uuid, p_wish text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  x public.gift_exchanges := public.my_exchange(p_exchange_id);
  v_wish text := nullif(btrim(coalesce(p_wish, '')), '');
begin
  if char_length(v_wish) > 300 then
    raise exception 'Keep it under 300 characters' using errcode = '22023';
  end if;
  update public.exchange_members set wish = v_wish where exchange_id = x.id and user_id = auth.uid();
end;
$$;

-- The organiser says two people mustn't draw each other (or may again).
create or replace function public.set_exchange_exclusion(p_exchange_id uuid, p_user_a uuid, p_user_b uuid, p_excluded boolean)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  x public.gift_exchanges := public.my_open_exchange(p_exchange_id);
  v_a uuid := least(p_user_a, p_user_b);
  v_b uuid := greatest(p_user_a, p_user_b);
begin
  if v_a = v_b or (select count(*) from public.exchange_members m where m.exchange_id = x.id and m.user_id in (v_a, v_b)) <> 2 then
    raise exception 'Pick two people in the exchange' using errcode = '22023';
  end if;
  if p_excluded then
    insert into public.exchange_exclusions (exchange_id, user_a, user_b) values (x.id, v_a, v_b) on conflict do nothing;
  else
    delete from public.exchange_exclusions where exchange_id = x.id and user_a = v_a and user_b = v_b;
  end if;
end;
$$;

-- Draws names: everyone gives to someone else, never to someone they're
-- kept apart from, and everyone is told. Errors if it can't be done.
create or replace function public.draw_exchange(p_exchange_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  x public.gift_exchanges := public.my_open_exchange(p_exchange_id);
  v_people uuid[];
  v_n int;
  v_ok boolean;
  v_found boolean := false;
begin
  select array_agg(user_id) into v_people from public.exchange_members where exchange_id = x.id;
  v_n := coalesce(array_length(v_people, 1), 0);
  if v_n < 3 then
    raise exception 'You need at least 3 people to draw names' using errcode = '22023';
  end if;

  -- Shuffle and give each person to the next one round the circle, until
  -- nobody gets someone they're kept apart from.
  for attempt in 1..500 loop
    select array_agg(u order by random()) into v_people from unnest(v_people) as u;
    v_ok := true;
    for i in 1..v_n loop
      if exists (
        select 1 from public.exchange_exclusions e
        where e.exchange_id = x.id
          and e.user_a = least(v_people[i], v_people[(i % v_n) + 1])
          and e.user_b = greatest(v_people[i], v_people[(i % v_n) + 1])
      ) then
        v_ok := false;
        exit;
      end if;
    end loop;
    if v_ok then
      v_found := true;
      exit;
    end if;
  end loop;
  if not v_found then
    raise exception 'Couldn’t draw names with those pairs kept apart. Remove one and try again.' using errcode = '22023';
  end if;

  delete from public.exchange_matches where exchange_id = x.id;
  insert into public.exchange_matches (exchange_id, giver_id, receiver_id)
  select x.id, v_people[i], v_people[(i % v_n) + 1] from generate_series(1, v_n) as i;
  update public.gift_exchanges set status = 'drawn', drawn_at = now() where id = x.id;

  begin
    perform public.send_push(
      v_people,
      'exchange_drawn',
      public.push_clip('Names drawn for ' || x.name),
      'Tap to see who you’re getting a gift for. Keep it secret!',
      jsonb_build_object('eventType', 'exchange_drawn', 'exchangeId', x.id)
    );
  exception when others then
    raise warning 'draw_exchange: push failed: %', sqlerrm;
  end;
end;
$$;

-- Deletes the exchange and its chat (organiser only).
create or replace function public.delete_exchange(p_exchange_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  x public.gift_exchanges := public.my_exchange(p_exchange_id);
begin
  if x.organiser_id <> auth.uid() then
    raise exception 'Only the organiser can do that' using errcode = '42501';
  end if;
  delete from public.gift_exchanges where id = x.id;
  delete from public.conversations where id = x.conversation_id;
end;
$$;

-- The caller's exchanges.
create or replace function public.my_exchanges()
returns table (
  id uuid, name text, budget numeric, gift_date date, organiser_id uuid, organiser_name text,
  code text, status text, member_count int, conversation_id uuid
)
language sql
stable
security definer
set search_path = ''
as $$
  select x.id, x.name, x.budget, x.gift_date, x.organiser_id, public.push_first_name(x.organiser_id),
         x.code, x.status,
         (select count(*)::int from public.exchange_members m where m.exchange_id = x.id),
         x.conversation_id
  from public.gift_exchanges x
  join public.exchange_members me on me.exchange_id = x.id and me.user_id = auth.uid()
  order by x.gift_date nulls last, x.created_at
$$;

-- One exchange for someone in it: who's in, your note, the pairs kept apart
-- (organiser only) and, once drawn, who you're getting a gift for and their note.
create or replace function public.exchange_details(p_exchange_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  x public.gift_exchanges := public.my_exchange(p_exchange_id);
  v_match uuid;
begin
  select receiver_id into v_match from public.exchange_matches where exchange_id = x.id and giver_id = auth.uid();
  return jsonb_build_object(
    'id', x.id, 'name', x.name, 'budget', x.budget, 'gift_date', x.gift_date,
    'organiser_id', x.organiser_id, 'organiser_name', public.push_first_name(x.organiser_id),
    'code', x.code, 'status', x.status, 'conversation_id', x.conversation_id,
    'my_wish', (select wish from public.exchange_members where exchange_id = x.id and user_id = auth.uid()),
    'members', coalesce((
      select jsonb_agg(jsonb_build_object('user_id', m.user_id, 'name', public.push_first_name(m.user_id),
                                          'has_wish', m.wish is not null) order by m.joined_at)
      from public.exchange_members m where m.exchange_id = x.id), '[]'::jsonb),
    'exclusions', case when x.organiser_id = auth.uid() then coalesce((
      select jsonb_agg(jsonb_build_array(e.user_a, e.user_b))
      from public.exchange_exclusions e where e.exchange_id = x.id), '[]'::jsonb) else '[]'::jsonb end,
    'match', case when v_match is null then null else jsonb_build_object(
      'user_id', v_match, 'name', public.push_first_name(v_match),
      'wish', (select wish from public.exchange_members where exchange_id = x.id and user_id = v_match)) end
  );
end;
$$;

revoke all on function public.create_exchange(text, numeric, date) from public, anon;
revoke all on function public.join_exchange(text) from public, anon;
revoke all on function public.leave_exchange(uuid) from public, anon;
revoke all on function public.remove_exchange_member(uuid, uuid) from public, anon;
revoke all on function public.update_exchange(uuid, text, numeric, date) from public, anon;
revoke all on function public.set_exchange_wish(uuid, text) from public, anon;
revoke all on function public.set_exchange_exclusion(uuid, uuid, uuid, boolean) from public, anon;
revoke all on function public.draw_exchange(uuid) from public, anon;
revoke all on function public.delete_exchange(uuid) from public, anon;
revoke all on function public.my_exchanges() from public, anon;
revoke all on function public.exchange_details(uuid) from public, anon;
grant execute on function public.create_exchange(text, numeric, date) to authenticated;
grant execute on function public.join_exchange(text) to authenticated;
grant execute on function public.leave_exchange(uuid) to authenticated;
grant execute on function public.remove_exchange_member(uuid, uuid) to authenticated;
grant execute on function public.update_exchange(uuid, text, numeric, date) to authenticated;
grant execute on function public.set_exchange_wish(uuid, text) to authenticated;
grant execute on function public.set_exchange_exclusion(uuid, uuid, uuid, boolean) to authenticated;
grant execute on function public.draw_exchange(uuid) to authenticated;
grant execute on function public.delete_exchange(uuid) to authenticated;
grant execute on function public.my_exchanges() to authenticated;
grant execute on function public.exchange_details(uuid) to authenticated;

commit;
