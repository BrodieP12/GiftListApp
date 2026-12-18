-- Undoes 025_group_chats.sql. Group and givers' chats are deleted with their
-- messages; direct chats and their messages stay. Cards go back to plain
-- text (their fallback line stays as the message).

begin;

drop trigger if exists prepare_message_card on public.messages;
drop function if exists public.prepare_message_card();
alter table public.messages drop constraint if exists messages_card_check;
alter table public.messages
  drop column if exists content_is_fallback,
  drop column if exists card,
  drop column if exists card_id,
  drop column if exists card_kind;

drop function if exists public.chat_member_counts(uuid[]);
drop function if exists public.open_list_chat(uuid);
drop function if exists public.leave_chat(uuid);
drop function if exists public.rename_chat(uuid, text);
drop function if exists public.add_chat_members(uuid, uuid[]);
drop function if exists public.create_group_chat(text, uuid[]);
drop function if exists public.chat_members_to_add(uuid[]);

drop trigger if exists leave_list_chat_of_departed_member on public.list_members;
drop function if exists public.leave_list_chat_of_departed_member();
drop trigger if exists guard_list_chat_participant on public.conversation_participants;
drop function if exists public.guard_list_chat_participant();

delete from public.conversations where kind <> 'direct';

-- Migration 008's version.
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

-- Migration 013's version.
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

-- Migration 011's version.
create or replace function public.push_on_message()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_recipients uuid[];
begin
  select array_agg(cp.user_id)
  into v_recipients
  from public.conversation_participants cp
  where cp.conversation_id = new.conversation_id
    and cp.user_id is distinct from new.sender_id;

  if v_recipients is null then
    return null;
  end if;

  perform public.send_push(
    v_recipients,
    'new_message',
    'Message from ' || public.push_display_name(new.sender_id),
    coalesce(nullif(public.push_clip(new.content), ''), 'Sent you a message'),
    jsonb_build_object('eventType', 'new_message', 'conversationId', new.conversation_id)
  );
  return null;
exception when others then
  raise warning 'push_on_message: %', sqlerrm;
  return null;
end;
$$;

drop function if exists public.are_friends(uuid, uuid);
drop function if exists public.chat_member_limit();

alter table public.conversation_participants
  drop column if exists added_by,
  drop column if exists joined_at;

drop index if exists public.conversations_one_per_list;
alter table public.conversations drop constraint if exists conversations_title_check;
alter table public.conversations drop constraint if exists conversations_list_check;
alter table public.conversations drop constraint if exists conversations_kind_check;
alter table public.conversations
  drop column if exists created_by,
  drop column if exists list_id,
  drop column if exists title,
  drop column if exists kind;

commit;
