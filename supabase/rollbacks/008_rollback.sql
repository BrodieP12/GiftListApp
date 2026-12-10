-- ==============================================================================
-- Undo for migrations/008_lock_down_access_rules.sql
-- Restores the access rules, functions and grants exactly as they were live on
-- 2026-12-09 (from pg_policies / pg_get_functiondef). Run in the SQL editor.
--
-- Deliberately KEEPS the username uniqueness index on display_name and the
-- new functions (get_public_profiles, find_profile, is_username_available):
-- they are additive and change no data.
-- Not stored in supabase/migrations so the CLI never runs it automatically.
-- ==============================================================================

begin;

-- profiles
create policy "Users can view any profile" on public.profiles
  for select to public using (true);

-- claims
drop policy if exists "Members (not owner) can view claims" on public.claims;
drop policy if exists "Members (not owner) can claim items" on public.claims;
create policy "Non-owners can view claims" on public.claims
  for select to public using (auth.uid() <> list_owner_id);
create policy "Non-owners can claim items" on public.claims
  for insert to public with check ((auth.uid() = claimed_by) and (auth.uid() <> list_owner_id));

-- conversations
create policy "Users can insert themselves as participant" on public.conversation_participants
  for insert to public with check (auth.uid() = user_id);
create policy "Anyone can create a conversation" on public.conversations
  for insert to public with check (true);

create or replace function public.create_conversation(other_user_id uuid)
returns uuid
language plpgsql security definer set search_path to 'public'
as $function$
declare
  v_conv_id uuid;
  v_existing uuid;
begin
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
    and cp.user_id != p_user_id;
$function$;

-- friends
drop policy if exists "friends_insert" on public.friends;
create policy "friends_insert" on public.friends
  for insert to authenticated with check (requester_id = auth.uid());
create policy "Users can send friend requests" on public.friends
  for insert to public with check (auth.uid() = requester_id);
create policy "Recipient can accept or decline" on public.friends
  for update to public using (auth.uid() = addressee_id);
create policy "Users can view their friend rows" on public.friends
  for select to public using ((auth.uid() = requester_id) or (auth.uid() = addressee_id));
create policy "Either party can remove" on public.friends
  for delete to public using ((auth.uid() = requester_id) or (auth.uid() = addressee_id));
grant update on public.friends to anon, authenticated;

-- function grants back to the Supabase defaults
grant execute on function public.create_conversation(uuid) to public, anon;
grant execute on function public.get_conversation_other_participants(uuid, uuid[]) to public, anon;
grant execute on function public.join_list_by_code(text) to public, anon;

commit;
