-- 025_group_chats.sql
--
-- Group chats, a givers' chat for each shared list, and item/list cards in
-- messages. Shown in the app while the group-chats / chat-cards flags are on.
--
-- - conversations.kind: 'direct' (every chat so far: two friends), 'group'
--   (named, started by someone with their friends) or 'list' (the givers'
--   chat of one shared list, one per list).
-- - Group chats: create_group_chat(), add_chat_members(), rename_chat() and
--   leave_chat(). People can only add their own friends; once in, everyone
--   can talk to everyone, friends or not.
-- - Givers' chats: open_list_chat() starts the list's chat or adds the caller
--   to it. Only the list's members can be in it, never its owner: a trigger
--   refuses the owner whatever adds them, and anyone who leaves the list (or
--   is removed) leaves its chat too. The owner can't read it, because only
--   people in a chat can read its messages (migration 001's rules).
-- - can_message(): direct chats still need the two people to be friends;
--   group chats need you to be in them; givers' chats need you to still be a
--   member of the list.
-- - Cards: a message can carry an item or a list (card_kind, card_id). The
--   database checks the sender can see it and saves what it showed (name,
--   price, photo, list title) in card. Never whether it's claimed. content
--   always holds text, so older apps still show something: when the sender
--   wrote nothing, it's a fallback line ("Shared an item: …") and
--   content_is_fallback says so.
-- - Pushes from group chats are titled with the chat's name.
--
-- Safe for every shipped app: their chats are all direct, which work as
-- before, and they never send cards.
--
-- Undo: supabase/rollbacks/025_rollback.sql

begin;

-- Conversations -----------------------------------------------------------------

alter table public.conversations
  add column if not exists kind text not null default 'direct',
  add column if not exists title text,
  add column if not exists list_id uuid references public.lists (id) on delete cascade,
  add column if not exists created_by uuid references public.profiles (id) on delete set null;

alter table public.conversations drop constraint if exists conversations_kind_check;
alter table public.conversations add constraint conversations_kind_check
  check (kind in ('direct', 'group', 'list'));
alter table public.conversations drop constraint if exists conversations_list_check;
alter table public.conversations add constraint conversations_list_check
  check ((kind = 'list') = (list_id is not null));
alter table public.conversations drop constraint if exists conversations_title_check;
alter table public.conversations add constraint conversations_title_check
  check (title is null or char_length(btrim(title)) between 1 and 60);

create unique index if not exists conversations_one_per_list
  on public.conversations (list_id) where kind = 'list';

alter table public.conversation_participants
  add column if not exists joined_at timestamptz not null default now(),
  add column if not exists added_by uuid references public.profiles (id) on delete set null;

-- The most people in one group chat.
create or replace function public.chat_member_limit()
returns int language sql immutable as $$ select 50 $$;

-- Whether two people are accepted friends.
create or replace function public.are_friends(p_a uuid, p_b uuid)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from public.friends f
    where f.status = 'accepted'
      and ((f.requester_id = p_a and f.addressee_id = p_b)
        or (f.requester_id = p_b and f.addressee_id = p_a))
  );
$$;
revoke all on function public.are_friends(uuid, uuid) from public, anon, authenticated;

-- Same as migration 008's, but only reuses a direct chat: two friends who are
-- in a group together still get their own one-to-one chat.
create or replace function public.create_conversation(other_user_id uuid)
returns uuid
language plpgsql security definer set search_path to 'public'
as $function$
declare
  v_conv_id uuid;
  v_existing uuid;
begin
  if auth.uid() is null then
    raise exception 'Not signed in';
  end if;

  if other_user_id = auth.uid() or not public.are_friends(auth.uid(), other_user_id) then
    raise exception 'You can only message friends';
  end if;

  select cp1.conversation_id into v_existing
  from public.conversation_participants cp1
  join public.conversation_participants cp2
    on cp1.conversation_id = cp2.conversation_id
  join public.conversations c
    on c.id = cp1.conversation_id
  where cp1.user_id = auth.uid()
    and cp2.user_id = other_user_id
    and c.kind = 'direct'
  limit 1;

  if v_existing is not null then
    return v_existing;
  end if;

  insert into public.conversations default values returning id into v_conv_id;
  insert into public.conversation_participants (conversation_id, user_id)
  values (v_conv_id, auth.uid()), (v_conv_id, other_user_id);

  return v_conv_id;
end;
$function$;

-- Who may send to a conversation (replaces migration 013's version).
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
revoke all on function public.can_message(uuid) from public, anon;
grant execute on function public.can_message(uuid) to authenticated;

-- A list's owner is never in its givers' chat, and only its members are.
create or replace function public.guard_list_chat_participant()
returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  v_list uuid;
begin
  select c.list_id into v_list
  from public.conversations c
  where c.id = new.conversation_id and c.kind = 'list';

  if v_list is not null and not exists (
    select 1
    from public.list_members m
    join public.lists l on l.id = m.list_id
    where m.list_id = v_list
      and m.user_id = new.user_id
      and m.role = 'member'
      and l.owner_id is distinct from new.user_id
  ) then
    raise exception 'Only people giving from this list can join its chat' using errcode = '42501';
  end if;
  return new;
end;
$$;
revoke all on function public.guard_list_chat_participant() from public, anon, authenticated;

drop trigger if exists guard_list_chat_participant on public.conversation_participants;
create trigger guard_list_chat_participant
  before insert or update on public.conversation_participants
  for each row execute function public.guard_list_chat_participant();

-- Leaving a list (or being removed) also leaves its givers' chat.
create or replace function public.leave_list_chat_of_departed_member()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  delete from public.conversation_participants p
  using public.conversations c
  where c.id = p.conversation_id
    and c.kind = 'list'
    and c.list_id = old.list_id
    and p.user_id = old.user_id;
  return old;
end;
$$;
revoke all on function public.leave_list_chat_of_departed_member() from public, anon, authenticated;

drop trigger if exists leave_list_chat_of_departed_member on public.list_members;
create trigger leave_list_chat_of_departed_member
  after delete on public.list_members
  for each row execute function public.leave_list_chat_of_departed_member();

-- Group chats ---------------------------------------------------------------------

-- Checks people can be added by the caller: their own friends, not themselves.
create or replace function public.chat_members_to_add(p_member_ids uuid[])
returns uuid[]
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_ids uuid[];
  v_id uuid;
begin
  select coalesce(array_agg(distinct m), '{}')
  into v_ids
  from unnest(coalesce(p_member_ids, '{}')) m
  where m is not null and m <> auth.uid();

  foreach v_id in array v_ids loop
    if not public.are_friends(auth.uid(), v_id) then
      raise exception 'You can only add your friends' using errcode = '42501';
    end if;
  end loop;
  return v_ids;
end;
$$;
revoke all on function public.chat_members_to_add(uuid[]) from public, anon, authenticated;

create or replace function public.create_group_chat(p_title text, p_member_ids uuid[])
returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
  v_ids uuid[];
  v_conv uuid;
begin
  if auth.uid() is null then
    raise exception 'Not signed in' using errcode = '42501';
  end if;
  if p_title is null or char_length(btrim(p_title)) not between 1 and 60 then
    raise exception 'Give the group a name of up to 60 characters' using errcode = '22023';
  end if;

  v_ids := public.chat_members_to_add(p_member_ids);
  if cardinality(v_ids) < 1 then
    raise exception 'Add at least one friend' using errcode = '22023';
  end if;
  if cardinality(v_ids) + 1 > public.chat_member_limit() then
    raise exception 'A group can have up to % people', public.chat_member_limit() using errcode = '22023';
  end if;

  insert into public.conversations (kind, title, created_by)
  values ('group', btrim(p_title), auth.uid())
  returning id into v_conv;

  insert into public.conversation_participants (conversation_id, user_id, added_by)
  select v_conv, u, auth.uid()
  from unnest(array[auth.uid()] || v_ids) u;

  return v_conv;
end;
$$;

create or replace function public.add_chat_members(p_conversation_id uuid, p_member_ids uuid[])
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_ids uuid[];
  v_count int;
begin
  if not exists (
    select 1
    from public.conversations c
    join public.conversation_participants me on me.conversation_id = c.id
    where c.id = p_conversation_id and c.kind = 'group' and me.user_id = auth.uid()
  ) then
    raise exception 'Not a group you are in' using errcode = '42501';
  end if;

  v_ids := public.chat_members_to_add(p_member_ids);
  select count(*) into v_count
  from public.conversation_participants p
  where p.conversation_id = p_conversation_id;

  if v_count + (
    select count(*) from unnest(v_ids) u
    where not exists (
      select 1 from public.conversation_participants p
      where p.conversation_id = p_conversation_id and p.user_id = u
    )
  ) > public.chat_member_limit() then
    raise exception 'A group can have up to % people', public.chat_member_limit() using errcode = '22023';
  end if;

  insert into public.conversation_participants (conversation_id, user_id, added_by)
  select p_conversation_id, u, auth.uid()
  from unnest(v_ids) u
  on conflict do nothing;
end;
$$;

create or replace function public.rename_chat(p_conversation_id uuid, p_title text)
returns void
language plpgsql security definer set search_path = ''
as $$
begin
  if p_title is null or char_length(btrim(p_title)) not between 1 and 60 then
    raise exception 'Give the group a name of up to 60 characters' using errcode = '22023';
  end if;
  update public.conversations c
  set title = btrim(p_title)
  where c.id = p_conversation_id
    and c.kind = 'group'
    and exists (
      select 1 from public.conversation_participants me
      where me.conversation_id = c.id and me.user_id = auth.uid()
    );
  if not found then
    raise exception 'Not a group you are in' using errcode = '42501';
  end if;
end;
$$;

-- Leaves a group or givers' chat. Direct chats can't be left. A group nobody
-- is in any more is deleted with its messages.
create or replace function public.leave_chat(p_conversation_id uuid)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_kind text;
begin
  select c.kind into v_kind from public.conversations c where c.id = p_conversation_id;
  if v_kind is null or v_kind = 'direct' then
    raise exception 'Only group chats can be left' using errcode = '22023';
  end if;

  delete from public.conversation_participants p
  where p.conversation_id = p_conversation_id and p.user_id = auth.uid();
  if not found then
    raise exception 'Not a chat you are in' using errcode = '42501';
  end if;

  if v_kind = 'group' and not exists (
    select 1 from public.conversation_participants p where p.conversation_id = p_conversation_id
  ) then
    delete from public.conversations c where c.id = p_conversation_id;
  end if;
end;
$$;

-- Givers' chats -------------------------------------------------------------------

-- Starts a list's givers' chat, or joins it, and returns its id. Only for the
-- list's members, never its owner (guard_list_chat_participant).
create or replace function public.open_list_chat(p_list_id uuid)
returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
  v_conv uuid;
begin
  if auth.uid() is null then
    raise exception 'Not signed in' using errcode = '42501';
  end if;
  if not exists (
    select 1
    from public.list_members m
    join public.lists l on l.id = m.list_id
    where m.list_id = p_list_id
      and m.user_id = auth.uid()
      and m.role = 'member'
      and l.owner_id is distinct from auth.uid()
  ) then
    raise exception 'Only people giving from this list can join its chat' using errcode = '42501';
  end if;

  insert into public.conversations (kind, list_id, created_by)
  values ('list', p_list_id, auth.uid())
  on conflict (list_id) where kind = 'list' do nothing;

  select c.id into v_conv
  from public.conversations c
  where c.list_id = p_list_id and c.kind = 'list';

  insert into public.conversation_participants (conversation_id, user_id, added_by)
  values (v_conv, auth.uid(), auth.uid())
  on conflict do nothing;

  return v_conv;
end;
$$;

-- How many people are in each of the caller's chats (they can't read other
-- people's participant rows themselves).
create or replace function public.chat_member_counts(p_conv_ids uuid[])
returns table (conversation_id uuid, member_count int)
language sql stable security definer set search_path = ''
as $$
  select p.conversation_id, count(*)::int
  from public.conversation_participants p
  where p.conversation_id = any (p_conv_ids)
    and exists (
      select 1 from public.conversation_participants me
      where me.conversation_id = p.conversation_id and me.user_id = auth.uid()
    )
  group by p.conversation_id;
$$;

revoke all on function public.create_group_chat(text, uuid[]) from public, anon;
revoke all on function public.add_chat_members(uuid, uuid[]) from public, anon;
revoke all on function public.rename_chat(uuid, text) from public, anon;
revoke all on function public.leave_chat(uuid) from public, anon;
revoke all on function public.open_list_chat(uuid) from public, anon;
revoke all on function public.chat_member_counts(uuid[]) from public, anon;
grant execute on function public.create_group_chat(text, uuid[]) to authenticated;
grant execute on function public.add_chat_members(uuid, uuid[]) to authenticated;
grant execute on function public.rename_chat(uuid, text) to authenticated;
grant execute on function public.leave_chat(uuid) to authenticated;
grant execute on function public.open_list_chat(uuid) to authenticated;
grant execute on function public.chat_member_counts(uuid[]) to authenticated;

-- Cards in messages ---------------------------------------------------------------

alter table public.messages
  add column if not exists card_kind text,
  add column if not exists card_id uuid,
  add column if not exists card jsonb,
  add column if not exists content_is_fallback boolean not null default false;

alter table public.messages drop constraint if exists messages_card_check;
alter table public.messages add constraint messages_card_check
  check ((card_kind is null) = (card_id is null)
    and (card_kind is null or card_kind in ('item', 'list')));

-- Fills a card in from the database, so it only ever shows what the sender
-- can see (and never claims), whatever the app sent.
create or replace function public.prepare_message_card()
returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  r record;
begin
  if new.card_kind is null then
    new.card := null;
    return new;
  end if;

  if new.card_kind = 'item' then
    select i.id, i.name, i.price, i.image_uri, l.id as list_id, l.title as list_title, l.owner_id
    into r
    from public.items i
    join public.lists l on l.id = i.list_id
    where i.id = new.card_id;
  else
    select l.id as list_id, l.title as list_title, l.owner_id,
           (select count(*) from public.items i where i.list_id = l.id) as item_count
    into r
    from public.lists l
    where l.id = new.card_id;
  end if;

  if not found or not (
    r.owner_id = new.sender_id
    or exists (
      select 1 from public.list_members m
      where m.list_id = r.list_id and m.user_id = new.sender_id
    )
  ) then
    raise exception 'You can only share things you can see' using errcode = '42501';
  end if;

  -- Two statements, not one CASE: an item row has no item_count and a list
  -- row has no name, and PL/pgSQL checks every field a statement names.
  if new.card_kind = 'item' then
    new.card := jsonb_build_object(
      'name', r.name, 'price', r.price, 'imageUri', r.image_uri,
      'listId', r.list_id, 'listTitle', r.list_title, 'ownerId', r.owner_id);
  else
    new.card := jsonb_build_object(
      'listId', r.list_id, 'listTitle', r.list_title, 'ownerId', r.owner_id,
      'ownerName', public.push_display_name(r.owner_id), 'itemCount', r.item_count);
  end if;
  return new;
end;
$$;
revoke all on function public.prepare_message_card() from public, anon, authenticated;

drop trigger if exists prepare_message_card on public.messages;
create trigger prepare_message_card
  before insert on public.messages
  for each row execute function public.prepare_message_card();

-- Pushes ------------------------------------------------------------------------------

-- Same as migration 011's, with group chats titled by their name.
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

commit;
