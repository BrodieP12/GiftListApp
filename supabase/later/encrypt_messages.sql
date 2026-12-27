-- encrypt_messages.sql
-- Switches on message encryption (prepared by migration 037): encrypts every
-- message already sent, and each new one as it arrives.
--
-- RUN ONLY AFTER the app update that reads messages through read_messages()
-- has reached people's phones. Older versions show "Update GiftList to read
-- this message." in place of the text until they update. They can still send.
--
-- To run it: move this file into supabase/migrations/ with the next free
-- number and merge to main.
--
-- Afterwards, run this by itself in the SQL editor to clear the old readable
-- copies out of the table's files:
--   vacuum full public.messages;
-- Backups made before this ran keep readable messages until they expire.
--
-- Safe to run twice. Undo: supabase/rollbacks/037_rollback.sql, which decrypts
-- everything and also undoes 037.

begin;

-- Nothing may be sent between encrypting the old messages and starting on new ones.
lock table public.messages in share row exclusive mode;

do $$
begin
  if public.message_key() is null then
    raise exception 'The messages_key secret is missing from Vault; run migration 037 first';
  end if;
end;
$$;

-- Moves a new message's text into content_encrypted, leaving a stand-in for
-- app versions that can't read it. Refuses the message if there's no key, so
-- readable text is never stored.
create or replace function public.encrypt_message()
returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  v_key text := public.message_key();
begin
  if v_key is null then
    raise exception 'Messages can’t be sent right now';
  end if;
  -- The table's own length check only sees the stand-in below.
  if new.content is null or char_length(btrim(new.content)) not between 1 and 2000 then
    raise exception 'Messages must be 1 to 2000 characters' using errcode = '23514';
  end if;
  -- Always replaced, so a sender can't supply their own.
  new.content_encrypted := extensions.pgp_sym_encrypt(
    new.content, v_key, 'cipher-algo=aes256, s2k-mode=1, compress-algo=0');
  new.content := 'Update GiftList to read this message.';
  return new;
end;
$$;
revoke all on function public.encrypt_message() from public, anon, authenticated, service_role;

drop trigger if exists encrypt_message on public.messages;
create trigger encrypt_message
  before insert on public.messages
  for each row execute function public.encrypt_message();

-- Messages already sent. Each is decrypted and compared before its readable
-- text goes; if any differs, nothing here is kept.
do $$
declare
  v_key text := public.message_key();
  v_ids uuid[];
begin
  select array_agg(id) into v_ids from public.messages where content_encrypted is null;

  update public.messages
  set content_encrypted = extensions.pgp_sym_encrypt(
    content, v_key, 'cipher-algo=aes256, s2k-mode=1, compress-algo=0')
  where id = any (v_ids);

  if exists (
    select 1 from public.messages
    where id = any (v_ids)
      and public.message_text(null, content_encrypted, v_key) is distinct from content
  ) then
    raise exception 'A message didn’t decrypt to the same text; nothing was changed';
  end if;

  update public.messages
  set content = 'Update GiftList to read this message.'
  where id = any (v_ids);
end;
$$;

-- From here on, a message can't be stored without its encrypted text.
alter table public.messages drop constraint if exists messages_encrypted;
alter table public.messages add constraint messages_encrypted check (content_encrypted is not null);

commit;
