-- Undoes 029_gift_exchanges.sql. Exchanges, their draws and their chats are deleted.

begin;

drop function if exists public.exchange_details(uuid);
drop function if exists public.my_exchanges();
drop function if exists public.delete_exchange(uuid);
drop function if exists public.draw_exchange(uuid);
drop function if exists public.set_exchange_exclusion(uuid, uuid, uuid, boolean);
drop function if exists public.set_exchange_wish(uuid, text);
drop function if exists public.update_exchange(uuid, text, numeric, date);
drop function if exists public.remove_exchange_member(uuid, uuid);
drop function if exists public.leave_exchange(uuid);
drop function if exists public.join_exchange(text);
drop function if exists public.create_exchange(text, numeric, date);
drop function if exists public.my_open_exchange(uuid);
drop function if exists public.my_exchange(uuid);
drop function if exists public.generate_exchange_code();

delete from public.conversations where kind = 'exchange';
drop table if exists public.exchange_matches;
drop table if exists public.exchange_exclusions;
drop table if exists public.exchange_members;
drop table if exists public.gift_exchanges;

-- 028's versions.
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


alter table public.conversations drop constraint if exists conversations_kind_check;
alter table public.conversations add constraint conversations_kind_check
  check (kind in ('direct', 'group', 'list', 'gift'));

commit;
