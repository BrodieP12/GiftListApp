-- ==============================================================================
-- 012_audit_fixes.sql
-- Fixes from the 2026-12-13 audit. Written against the live policy names
-- (read from pg_policies on 2026-12-13).
--
--   1. messages: only accepted friends can message each other. Before this,
--      removing a friend did not stop them messaging you in an existing chat.
--      Message text is capped at 2000 characters.
--   2. list_members: members can leave a shared list, and the owner can remove
--      a member. The owner can no longer add other people to a list directly
--      (joining stays a share-code action, through join_list_by_code). A member
--      who leaves or is removed has their claims on that list released.
--   3. lists: share codes are made by the database with a secure random
--      source, and an existing code is kept when the owner edits the list.
--      Before this, every save in List Settings replaced the code, so codes
--      people had already been sent stopped working.
--   4. Account deletion: claims and items now go when their user's profile
--      goes, so deleting an account (delete-account Edge Function) can't be
--      blocked by them.
--   5. Length limits on text people type, so nobody can store megabytes in a
--      title or message. Every live row was within them on 2026-12-13.
--   6. Trigger functions can no longer be called through the API.
--   7. feedback: user_id and user_email may be empty. Live had them NOT NULL,
--      so anonymous feedback and feedback sent while signed out (the shake
--      button on the sign-in screen) always failed; 010 already sets both to
--      null for those. Also lets delete-account anonymize a user's feedback.
--   8. items: the database stamps updated_at whenever an item's details
--      change, so the app can warn someone who claimed an item that the owner
--      edited it afterwards. The server clock is used so a phone with the
--      wrong time can't hide an edit.
--
-- Safe for every shipped app version (v1.0.12 and later): v1.0.18 and older
-- send their own share code on create, which is kept; on later saves the
-- stored code is kept instead of the new one they send. Their extra
-- list_members upsert after creating a list now fails quietly, as the owner is
-- already a member through the add_owner_as_member trigger.
-- Undo: supabase/rollbacks/012_rollback.sql
-- ==============================================================================

begin;

-- ------------------------------------------------------------------------------
-- 1. messages
-- ------------------------------------------------------------------------------

-- Whether the caller is in the conversation and is an accepted friend of every
-- other participant. SECURITY DEFINER because participant rows of other users
-- are hidden from the caller by RLS.
create or replace function public.can_message(p_conversation_id uuid)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select auth.uid() is not null
    and exists (
      select 1 from public.conversation_participants me
      where me.conversation_id = p_conversation_id and me.user_id = auth.uid()
    )
    and not exists (
      select 1 from public.conversation_participants other
      where other.conversation_id = p_conversation_id
        and other.user_id <> auth.uid()
        and not exists (
          select 1 from public.friends f
          where f.status = 'accepted'
            and ((f.requester_id = auth.uid() and f.addressee_id = other.user_id)
              or (f.addressee_id = auth.uid() and f.requester_id = other.user_id))
        )
    );
$$;
revoke all on function public.can_message(uuid) from public, anon;
grant execute on function public.can_message(uuid) to authenticated;

drop policy if exists "Participants can send messages" on public.messages;
create policy "Friends can send messages" on public.messages
  for insert to authenticated
  with check (sender_id = auth.uid() and public.can_message(conversation_id));

alter table public.messages drop constraint if exists messages_content_length;
alter table public.messages add constraint messages_content_length
  check (char_length(btrim(content)) between 1 and 2000);

-- ------------------------------------------------------------------------------
-- 2. list_members
-- ------------------------------------------------------------------------------
drop policy if exists "Owner can manage members" on public.list_members;
drop policy if exists "Owner can remove members" on public.list_members;
drop policy if exists "Members can leave lists" on public.list_members;

create policy "Owner can remove members" on public.list_members
  for delete to authenticated
  using (role = 'member' and public.is_list_owner(list_id));

create policy "Members can leave lists" on public.list_members
  for delete to authenticated
  using (role = 'member' and user_id = auth.uid());

-- Releases a departing member's claims on that list, so the owner's items
-- don't stay "claimed" by someone who can no longer see them.
create or replace function public.release_claims_of_departed_member()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  delete from public.claims
  where list_id = old.list_id and claimed_by = old.user_id;
  return old;
end $$;
revoke all on function public.release_claims_of_departed_member() from public, anon, authenticated;

drop trigger if exists release_claims_of_departed_member on public.list_members;
create trigger release_claims_of_departed_member
  after delete on public.list_members
  for each row execute function public.release_claims_of_departed_member();

-- ------------------------------------------------------------------------------
-- 3. share codes
-- ------------------------------------------------------------------------------

-- A random, unused 7-character code (A-Z, 0-9), from pgcrypto's secure source.
-- SECURITY DEFINER so the "unused" check sees every list, not just the
-- caller's (RLS would hide the rest).
create or replace function public.generate_share_code()
returns text
language plpgsql volatile security definer set search_path = ''
as $$
declare
  alphabet constant text := 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
  bytes bytea;
  code text;
begin
  loop
    bytes := extensions.gen_random_bytes(7);
    code := '';
    for i in 0..6 loop
      -- 252 is the largest multiple of 36 below 256; re-drawing above it
      -- would remove the tiny bias, which is not worth the loop here.
      code := code || substr(alphabet, (get_byte(bytes, i) % 36) + 1, 1);
    end loop;
    exit when not exists (select 1 from public.lists where share_code = code);
  end loop;
  return code;
end $$;
revoke all on function public.generate_share_code() from public, anon, authenticated;

-- Private lists have no code. A sharable list keeps the code it already has;
-- otherwise a well-formed code sent by an older app is accepted, and anything
-- else is replaced with a new random one.
create or replace function public.manage_share_code()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if new.is_private then
    new.share_code := null;
  elsif tg_op = 'UPDATE' and not old.is_private and old.share_code is not null then
    new.share_code := old.share_code;
  elsif new.share_code is null or new.share_code !~ '^[A-Z0-9]{7}$' then
    new.share_code := public.generate_share_code();
  end if;
  return new;
end $$;
revoke all on function public.manage_share_code() from public, anon, authenticated;

drop trigger if exists manage_share_code on public.lists;
create trigger manage_share_code
  before insert or update of is_private, share_code on public.lists
  for each row execute function public.manage_share_code();

-- ------------------------------------------------------------------------------
-- 4. account deletion: rows that pointed at a profile without ON DELETE
-- ------------------------------------------------------------------------------
alter table public.claims drop constraint if exists claims_claimed_by_fkey;
alter table public.claims add constraint claims_claimed_by_fkey
  foreign key (claimed_by) references public.profiles(id) on delete cascade;

alter table public.claims drop constraint if exists claims_list_owner_id_fkey;
alter table public.claims add constraint claims_list_owner_id_fkey
  foreign key (list_owner_id) references public.profiles(id) on delete cascade;

alter table public.items drop constraint if exists items_owner_id_fkey;
alter table public.items add constraint items_owner_id_fkey
  foreign key (owner_id) references public.profiles(id) on delete cascade;

-- ------------------------------------------------------------------------------
-- 5. length limits
-- ------------------------------------------------------------------------------
alter table public.lists drop constraint if exists lists_title_length;
alter table public.lists add constraint lists_title_length
  check (char_length(title) <= 100);

alter table public.items drop constraint if exists items_text_lengths;
alter table public.items add constraint items_text_lengths
  check (
    char_length(name) <= 500
    and char_length(coalesce(description, '')) <= 5000
    and char_length(coalesce(url, '')) <= 2048
    and char_length(coalesce(image_uri, '')) <= 2048
  );

alter table public.profiles drop constraint if exists profiles_text_lengths;
alter table public.profiles add constraint profiles_text_lengths
  check (
    char_length(coalesce(display_name, '')) <= 50
    and char_length(coalesce(given_name, '')) <= 100
    and char_length(coalesce(family_name, '')) <= 100
    and char_length(coalesce(photo_url, '')) <= 2048
  );

-- ------------------------------------------------------------------------------
-- 6. trigger functions are not API endpoints
-- ------------------------------------------------------------------------------
revoke all on function public.add_owner_as_member() from public, anon, authenticated;
revoke all on function public.handle_new_user() from public, anon, authenticated;

-- ------------------------------------------------------------------------------
-- 7. feedback without a sender
-- ------------------------------------------------------------------------------
alter table public.feedback alter column user_id drop not null;
alter table public.feedback alter column user_email drop not null;

-- ------------------------------------------------------------------------------
-- 8. items.updated_at
-- ------------------------------------------------------------------------------
create or replace function public.stamp_item_updated_at()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if (new.name, new.description, new.price, new.url, new.image_uri, new.substitutions)
     is distinct from
     (old.name, old.description, old.price, old.url, old.image_uri, old.substitutions) then
    new.updated_at := now();
  else
    new.updated_at := old.updated_at;
  end if;
  return new;
end;
$$;
revoke all on function public.stamp_item_updated_at() from public, anon, authenticated;

drop trigger if exists stamp_item_updated_at on public.items;
create trigger stamp_item_updated_at
  before update on public.items
  for each row execute function public.stamp_item_updated_at();

commit;
