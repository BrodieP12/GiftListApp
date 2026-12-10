-- ==============================================================================
-- 008_lock_down_access_rules.sql
-- Security fixes from the 2026-12-09 audit, written against the LIVE policy
-- names (read from pg_policies), not against 001/002.
--
--   1. profiles: signed-out callers can no longer read profiles. Makes the
--      existing username (display_name, labelled "Username" in the app) unique
--      and adds the get_public_profiles() / find_profile() functions the
--      new app uses. Signed-in table reads stay ON for now, because app
--      v1.0.14 still reads other users' profiles directly; 009 removes them
--      once nobody runs v1.0.14.
--   2. claims: you can only see/make claims on lists you belong to and don't own.
--   4. conversations: chats only between accepted friends; nobody can add
--      themselves to someone else's conversation.
--   9. friends: requests always start as 'pending'; the recipient can change
--      only the status.
--
-- Safe for both the shipped v1.0.14 app and the new app. Changes no rows: it
-- only swaps policies/functions/grants and adds a uniqueness index.
-- Undo: supabase/rollbacks/008_rollback.sql
-- ==============================================================================

begin;

-- ------------------------------------------------------------------------------
-- 1. profiles
-- ------------------------------------------------------------------------------
-- "Users can view any profile" applies to signed-out callers too (role public).
-- "profiles_read_all" (signed-in only) stays until 009.
drop policy if exists "Users can view any profile" on public.profiles;

-- Usernames live in display_name: every app version labels that field
-- "Username" at sign-up. Make them unique ignoring case. Blank names (profiles
-- auto-created before sign-up finishes) are left out. Existing names are kept
-- exactly as they are; the new app only lets people pick 3-30 lowercase
-- letters, digits, '_' and '.'.
do $$
declare
  clashes text;
begin
  select string_agg(format('%s (%s accounts)', name, n), ', ')
    into clashes
  from (
    select lower(trim(display_name)) as name, count(*) as n
    from public.profiles
    where nullif(trim(display_name), '') is not null
    group by 1 having count(*) > 1
  ) d;
  if clashes is not null then
    raise exception 'Usernames used by more than one account (ignoring case): %. Rename all but one in the profiles table, then run this again. Nothing was changed.', clashes;
  end if;
end $$;

create unique index if not exists profiles_display_name_unique
  on public.profiles (lower(trim(display_name)))
  where nullif(trim(display_name), '') is not null;

-- An earlier draft of this migration added a separate, empty "username"
-- column. If it was run, remove that column again, but only while it's empty.
do $$
begin
  if exists (select 1 from information_schema.columns
             where table_schema = 'public' and table_name = 'profiles' and column_name = 'username') then
    if exists (select 1 from public.profiles where username is not null) then
      raise notice 'profiles.username has values; left in place. Copy them into display_name by hand if wanted.';
    else
      alter table public.profiles drop column username;
    end if;
  end if;
end $$;

-- Sign-up checks this before the account exists, so signed-out callers may use
-- it. It only says whether a handle is taken, like any social app.
create or replace function public.is_username_available(p_username text)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select not exists (
    select 1 from public.profiles
    where lower(trim(display_name)) = lower(ltrim(trim(p_username), '@'))
  );
$$;

-- Public fields of users the caller is connected to: self, friend rows (any
-- status), shared lists, shared conversations.
-- (dropped first: an earlier draft returned an extra "username" column)
drop function if exists public.get_public_profiles(uuid[]);
create function public.get_public_profiles(p_ids uuid[])
returns table (
  id uuid, email text, display_name text, given_name text,
  family_name text, photo_url text
)
language sql stable security definer set search_path = ''
as $$
  select p.id, p.email, p.display_name, p.given_name, p.family_name, p.photo_url
  from public.profiles p
  where p.id = any(p_ids)
    and auth.uid() is not null
    and (
      p.id = auth.uid()
      or exists (
        select 1 from public.friends f
        where (f.requester_id = auth.uid() and f.addressee_id = p.id)
           or (f.addressee_id = auth.uid() and f.requester_id = p.id)
      )
      or exists (
        select 1 from public.list_members a
        join public.list_members b on b.list_id = a.list_id
        where a.user_id = auth.uid() and b.user_id = p.id
      )
      or exists (
        select 1 from public.lists l
        join public.list_members m on m.list_id = l.id
        where (l.owner_id = auth.uid() and m.user_id = p.id)
           or (m.user_id = auth.uid() and l.owner_id = p.id)
      )
      or exists (
        select 1 from public.conversation_participants a
        join public.conversation_participants b on b.conversation_id = a.conversation_id
        where a.user_id = auth.uid() and b.user_id = p.id
      )
    );
$$;

-- Friend search: exact email or exact @username (case-insensitive). No partial
-- matches, so it can't be used to list users.
drop function if exists public.find_profile(text);
create function public.find_profile(p_query text)
returns table (
  id uuid, email text, display_name text, given_name text,
  family_name text, photo_url text
)
language sql stable security definer set search_path = ''
as $$
  select p.id, p.email, p.display_name, p.given_name, p.family_name, p.photo_url
  from public.profiles p
  where auth.uid() is not null
    and nullif(trim(p_query), '') is not null
    and (lower(p.email) = lower(trim(p_query))
      or lower(trim(p.display_name)) = lower(ltrim(trim(p_query), '@')))
  limit 1;
$$;

-- ------------------------------------------------------------------------------
-- 2. claims — derive the list from the item; never trust client-sent ids.
-- ------------------------------------------------------------------------------
drop policy if exists "Non-owners can view claims" on public.claims;
drop policy if exists "Non-owners can claim items" on public.claims;
drop policy if exists "Members (not owner) can view claims" on public.claims;
drop policy if exists "Members (not owner) can claim items" on public.claims;

create policy "Members (not owner) can view claims" on public.claims
  for select to authenticated
  using (
    exists (
      select 1 from public.items i
      where i.id = claims.item_id
        and public.has_list_access(i.list_id)
        and not public.is_list_owner(i.list_id)
    )
  );

create policy "Members (not owner) can claim items" on public.claims
  for insert to authenticated
  with check (
    claimed_by = auth.uid()
    and exists (
      select 1 from public.items i
      join public.lists l on l.id = i.list_id
      where i.id = claims.item_id
        and i.list_id = claims.list_id
        and l.owner_id = claims.list_owner_id
        and l.owner_id <> auth.uid()
        and public.is_list_member(i.list_id)
    )
  );
-- "Claimer can delete own claim" stays as is.

-- ------------------------------------------------------------------------------
-- 4. conversations — only create_conversation() adds rows.
-- ------------------------------------------------------------------------------
drop policy if exists "Users can insert themselves as participant" on public.conversation_participants;
drop policy if exists "Anyone can create a conversation" on public.conversations;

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

  if other_user_id = auth.uid() or not exists (
    select 1 from public.friends f
    where f.status = 'accepted'
      and ((f.requester_id = auth.uid() and f.addressee_id = other_user_id)
        or (f.requester_id = other_user_id and f.addressee_id = auth.uid()))
  ) then
    raise exception 'You can only message friends';
  end if;

  select cp1.conversation_id into v_existing
  from public.conversation_participants cp1
  join public.conversation_participants cp2
    on cp1.conversation_id = cp2.conversation_id
  where cp1.user_id = auth.uid()
    and cp2.user_id = other_user_id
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

-- p_user_id is ignored (kept so installed app versions keep working); the
-- caller is always auth.uid(), and only conversations they are in count.
create or replace function public.get_conversation_other_participants(p_user_id uuid, p_conv_ids uuid[])
returns table (
  conversation_id uuid, id uuid, email text, display_name text,
  given_name text, family_name text, photo_url text
)
language sql security definer set search_path to 'public'
as $function$
  select cp.conversation_id, p.id, p.email, p.display_name,
         p.given_name, p.family_name, p.photo_url
  from conversation_participants cp
  join profiles p on p.id = cp.user_id
  where cp.conversation_id = any(p_conv_ids)
    and cp.user_id <> auth.uid()
    and exists (
      select 1 from conversation_participants me
      where me.conversation_id = cp.conversation_id
        and me.user_id = auth.uid()
    );
$function$;

-- ------------------------------------------------------------------------------
-- 9. friends — drop the duplicate public-role policies, keep the
-- authenticated ones, force 'pending' on insert, and allow only status updates.
-- ------------------------------------------------------------------------------
drop policy if exists "Users can send friend requests" on public.friends;
drop policy if exists "Recipient can accept or decline" on public.friends;
drop policy if exists "Users can view their friend rows" on public.friends;
drop policy if exists "Either party can remove" on public.friends;
drop policy if exists "friends_insert" on public.friends;

create policy "friends_insert" on public.friends
  for insert to authenticated
  with check (requester_id = auth.uid() and status = 'pending');

revoke update on public.friends from anon, authenticated;
grant update (status, updated_at) on public.friends to authenticated;

-- ------------------------------------------------------------------------------
-- Signed-out callers can't use the client RPCs.
-- ------------------------------------------------------------------------------
revoke execute on function public.get_public_profiles(uuid[]) from public, anon;
revoke execute on function public.find_profile(text) from public, anon;
revoke execute on function public.create_conversation(uuid) from public, anon;
revoke execute on function public.get_conversation_other_participants(uuid, uuid[]) from public, anon;
revoke execute on function public.join_list_by_code(text) from public, anon;
grant execute on function public.get_public_profiles(uuid[]) to authenticated;
grant execute on function public.find_profile(text) to authenticated;
grant execute on function public.is_username_available(text) to anon, authenticated;
grant execute on function public.create_conversation(uuid) to authenticated;
grant execute on function public.get_conversation_other_participants(uuid, uuid[]) to authenticated;
grant execute on function public.join_list_by_code(text) to authenticated;

commit;
