-- Undoes 037_message_encryption.sql, and encrypt_messages.sql if it has run:
-- every message is stored as readable text again. The app then reads the table
-- directly. The messages_key secret stays in Vault, so backups made meanwhile
-- can still be read.

begin;

lock table public.messages in share row exclusive mode;

alter table public.messages drop constraint if exists messages_encrypted;
drop trigger if exists encrypt_message on public.messages;
drop function if exists public.encrypt_message();

-- Decrypts directly, not through message_text(): a message that can't be
-- decrypted must stop the rollback, not be replaced by the stand-in.
do $$
begin
  if exists (select 1 from public.messages where content_encrypted is not null) then
    if public.message_key() is null then
      raise exception 'The messages_key secret is missing from Vault; messages can’t be decrypted';
    end if;
    update public.messages
    set content = extensions.pgp_sym_decrypt(content_encrypted, public.message_key())
    where content_encrypted is not null;
  end if;
end;
$$;

-- Back to migration 029's.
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

drop function if exists public.read_messages(uuid[], boolean);
drop function if exists public.message_text(text, bytea, text);
drop function if exists public.message_key();
alter table public.messages drop column if exists content_encrypted;

commit;
