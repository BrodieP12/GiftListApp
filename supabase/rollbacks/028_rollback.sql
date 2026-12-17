-- Undoes 028_group_gifts.sql. Group gifts, pledges and their chats are
-- deleted; reservations they made stay as ordinary reservations.

begin;

drop trigger if exists cancel_group_gift_without_claim on public.claims;
drop function if exists public.cancel_group_gift_without_claim();
drop trigger if exists leave_group_gifts_of_departed_member on public.list_members;
drop function if exists public.leave_group_gifts_of_departed_member();

drop function if exists public.group_gift_pledges_for(uuid);
drop function if exists public.group_gifts_for_list(uuid);
drop function if exists public.set_pledge_paid(uuid, uuid, boolean);
drop function if exists public.cancel_group_gift(uuid);
drop function if exists public.mark_group_gift_bought(uuid);
drop function if exists public.set_group_gift_target(uuid, numeric);
drop function if exists public.my_open_group_gift(uuid);
drop function if exists public.pledge_group_gift(uuid, numeric);
drop function if exists public.start_group_gift(uuid, numeric, numeric);
drop function if exists public.visible_group_gift(uuid);

delete from public.conversations where kind = 'gift';
drop table if exists public.group_gift_pledges;
drop table if exists public.group_gifts;

-- 025's versions.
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


alter table public.conversations drop constraint if exists conversations_kind_check;
alter table public.conversations add constraint conversations_kind_check
  check (kind in ('direct', 'group', 'list'));

drop function if exists public.push_money(numeric);
drop function if exists public.push_first_name(uuid);
drop function if exists public.is_list_giver(uuid, uuid);

commit;
