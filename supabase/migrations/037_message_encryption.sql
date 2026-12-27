-- 037_message_encryption.sql
-- Gets chat messages ready to be stored encrypted. Nothing is encrypted yet:
-- app versions from before this read messages straight from the table, so the
-- switch-on is a separate step (supabase/later/encrypt_messages.sql) for once
-- phones have the update.
--
-- What it protects: someone holding a copy of the database (a leaked backup,
-- dump or export) can't read messages. The key is in Supabase Vault, whose own
-- root key Supabase keeps outside the database.
-- What it doesn't: anyone who can run SQL on the live project, which includes
-- the developer, can still read them; and push previews go through Expo and
-- the phone's push service as readable text.
--
-- - messages.content_encrypted holds the text (PGP symmetric, AES-256, with an
--   integrity check). While it's null, content is the text.
-- - read_messages() gives the people in a chat its messages, decrypted.
-- - Pushes read the text through message_text() too.
-- - Item and list cards aren't encrypted: they copy rows of items and lists,
--   which aren't either.
--
-- LOSING THE VAULT SECRET `messages_key` LOSES EVERY ENCRYPTED MESSAGE. When
-- moving to a new Supabase project with pg_dump, copy the project's Vault root
-- key as well (https://supabase.com/docs/guides/database/vault).
--
-- Safe to run twice. Undo: supabase/rollbacks/037_rollback.sql.

begin;

create extension if not exists pgcrypto with schema extensions;

alter table public.messages add column if not exists content_encrypted bytea;

-- The key is made here, inside the database, so it's never in a file or log.
do $$
begin
  if not exists (select 1 from vault.secrets where name = 'messages_key') then
    perform vault.create_secret(
      encode(extensions.gen_random_bytes(32), 'hex'),
      'messages_key',
      'Encrypts GiftList chat messages. Deleting or changing it makes them unreadable for good.');
  end if;
end;
$$;

-- The messages key, or null if Vault doesn't have it. For the functions below
-- only: nobody can call it through the API.
create or replace function public.message_key()
returns text
language sql stable security definer set search_path = ''
as $$
  select s.decrypted_secret from vault.decrypted_secrets s where s.name = 'messages_key' limit 1;
$$;
revoke all on function public.message_key() from public, anon, authenticated, service_role;

-- A message's text from its two columns. One that can't be decrypted gets a
-- stand-in, so it doesn't stop the rest of the chat from loading.
create or replace function public.message_text(p_content text, p_encrypted bytea, p_key text)
returns text
language plpgsql stable set search_path = ''
as $$
begin
  if p_encrypted is null then
    return p_content;
  end if;
  return coalesce(extensions.pgp_sym_decrypt(p_encrypted, p_key), 'This message can’t be shown right now.');
exception when others then
  raise warning 'message_text: %', sqlerrm;
  return 'This message can’t be shown right now.';
end;
$$;
revoke all on function public.message_text(text, bytea, text) from public, anon, authenticated, service_role;

-- Messages in the given chats, oldest first, or only each chat's newest one.
-- Chats the caller isn't in give nothing.
create or replace function public.read_messages(p_conversation_ids uuid[], p_latest_only boolean default false)
returns table (
  id uuid,
  conversation_id uuid,
  sender_id uuid,
  content text,
  created_at timestamptz,
  card_kind text,
  card_id uuid,
  card jsonb,
  content_is_fallback boolean
)
language plpgsql stable security definer set search_path = ''
as $$
#variable_conflict use_column
declare
  v_key text := public.message_key();
begin
  return query
  select m.id, m.conversation_id, m.sender_id,
         public.message_text(m.content, m.content_encrypted, v_key),
         m.created_at, m.card_kind, m.card_id, m.card, m.content_is_fallback
  from public.messages m
  where m.conversation_id = any (p_conversation_ids)
    and exists (
      select 1 from public.conversation_participants cp
      where cp.conversation_id = m.conversation_id and cp.user_id = auth.uid()
    )
    and (
      not coalesce(p_latest_only, false)
      or m.id = (
        select l.id from public.messages l
        where l.conversation_id = m.conversation_id
        order by l.created_at desc, l.id desc
        limit 1
      )
    )
  order by m.created_at, m.id;
end;
$$;
revoke all on function public.read_messages(uuid[], boolean) from public, anon, authenticated, service_role;
grant execute on function public.read_messages(uuid[], boolean) to authenticated;

-- Same as migration 029's, reading the text through message_text().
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
  v_body := coalesce(nullif(public.push_clip(
    public.message_text(new.content, new.content_encrypted, public.message_key())), ''), 'Sent you a message');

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

commit;
