-- 013_rollback.sql — puts messages, list_members, lists, claims, items and
-- profiles back as they were before 013. No data is changed either way, except
-- that share codes made while 013 was live are kept.

begin;

-- 8. items.updated_at
drop trigger if exists stamp_item_updated_at on public.items;
drop function if exists public.stamp_item_updated_at();

-- 1. messages
drop policy if exists "Friends can send messages" on public.messages;
create policy "Participants can send messages" on public.messages
  for insert to public
  with check ((auth.uid() = sender_id) and public.is_conversation_participant(conversation_id));
drop function if exists public.can_message(uuid);
alter table public.messages drop constraint if exists messages_content_length;

-- 2. list_members
drop policy if exists "Owner can remove members" on public.list_members;
drop policy if exists "Members can leave lists" on public.list_members;
create policy "Owner can manage members" on public.list_members
  for all to public using (public.is_list_owner(list_id));
drop trigger if exists release_claims_of_departed_member on public.list_members;
drop function if exists public.release_claims_of_departed_member();

-- 3. share codes
drop trigger if exists manage_share_code on public.lists;
drop function if exists public.manage_share_code();
drop function if exists public.generate_share_code();

-- 4. foreign keys without ON DELETE
alter table public.claims drop constraint if exists claims_claimed_by_fkey;
alter table public.claims add constraint claims_claimed_by_fkey
  foreign key (claimed_by) references public.profiles(id);
alter table public.claims drop constraint if exists claims_list_owner_id_fkey;
alter table public.claims add constraint claims_list_owner_id_fkey
  foreign key (list_owner_id) references public.profiles(id);
alter table public.items drop constraint if exists items_owner_id_fkey;
alter table public.items add constraint items_owner_id_fkey
  foreign key (owner_id) references public.profiles(id);

-- 5. length limits
alter table public.lists drop constraint if exists lists_title_length;
alter table public.items drop constraint if exists items_text_lengths;
alter table public.profiles drop constraint if exists profiles_text_lengths;

-- 6. trigger functions
grant execute on function public.add_owner_as_member() to public;
grant execute on function public.handle_new_user() to public;

-- 7. feedback: user_id/user_email stay nullable. Making them NOT NULL again
-- would fail once anonymous feedback exists, and would break it again.

commit;
