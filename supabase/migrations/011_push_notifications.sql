-- 011_push_notifications.sql
--
-- Push notifications: alerts that arrive while the app is in the background
-- or closed. Until now notifications only came from the app's realtime
-- listener (src/services/notificationListener.ts), which stops when Android
-- suspends the app.
--
-- How it works:
-- - The app saves each device's Expo push token through
--   register_push_token() (and removes it on logout). Tokens live in
--   push_tokens, which users can't read or write directly.
-- - Triggers on friends / messages / items / list_members / claims work out
--   who should hear about each change, using the same rules as the realtime
--   listener, and skip anyone whose notification preferences turn that event
--   off (profiles.notification_preferences, defaults as in
--   src/constants/notifications.ts).
-- - send_push() posts the messages to Expo's push service with pg_net. The
--   request is only sent if the change commits, and a failure never blocks
--   the user's change.
-- - Expo answers with a ticket per device; tokens it reports as
--   DeviceNotRegistered (app uninstalled) are deleted the next time a push
--   is sent (prune_dead_push_tokens).
--
-- While the app is open, the realtime listener shows notifications and the
-- app hides incoming pushes, so nothing is shown twice.
--
-- Undo: supabase/rollbacks/011_rollback.sql

begin;

create extension if not exists pg_net with schema extensions;

-- Tables ---------------------------------------------------------------------

create table if not exists public.push_tokens (
  token text primary key,
  user_id uuid not null references auth.users (id) on delete cascade,
  platform text not null default 'unknown',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists push_tokens_user_id_idx on public.push_tokens (user_id);
alter table public.push_tokens enable row level security;
revoke all on table public.push_tokens from anon, authenticated;

-- Requests sent to Expo whose tickets haven't been checked yet.
create table if not exists public.push_sends (
  request_id bigint primary key,
  tokens text[] not null,
  created_at timestamptz not null default now()
);
alter table public.push_sends enable row level security;
revoke all on table public.push_sends from anon, authenticated;

-- App-facing functions -------------------------------------------------------

-- Saves this device's token for the signed-in user. A token belongs to one
-- device, so signing in as someone else on the same phone moves it.
create or replace function public.register_push_token(p_token text, p_platform text default null)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := auth.uid();
begin
  if uid is null then
    raise exception 'Not signed in';
  end if;
  if p_token is null
     or length(p_token) > 200
     or p_token !~ '^Expo(nent)?PushToken\[[^]]+\]$' then
    raise exception 'Invalid push token';
  end if;

  insert into public.push_tokens (token, user_id, platform)
  values (p_token, uid, coalesce(nullif(left(p_platform, 20), ''), 'unknown'))
  on conflict (token) do update
    set user_id = excluded.user_id,
        platform = excluded.platform,
        updated_at = now();
end;
$$;

-- Removes this device's token (called before signing out).
create or replace function public.unregister_push_token(p_token text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  delete from public.push_tokens
  where token = p_token and user_id = auth.uid();
end;
$$;

-- Helpers --------------------------------------------------------------------

-- Same limit as renderNotificationTemplate in NotificationService.ts.
create or replace function public.push_clip(p_value text)
returns text
language sql
immutable
set search_path = ''
as $$
  select case
    when p_value is null or btrim(p_value) = '' then ''
    when length(btrim(p_value)) <= 140 then btrim(p_value)
    else left(btrim(p_value), 139) || '…'
  end;
$$;

-- Username, then full name. Unlike the in-app listener, never the email:
-- pushes can show on a locked screen.
create or replace function public.push_display_name(p_user uuid)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select public.push_clip(coalesce(
    (select coalesce(
       nullif(btrim(p.display_name), ''),
       nullif(btrim(concat_ws(' ', p.given_name, p.family_name)), ''))
     from public.profiles p
     where p.id = p_user),
    'Someone'));
$$;

-- Whether a user's saved preferences allow an event. Mirrors
-- mergeNotificationPreferences: only boolean switches are read, anything else
-- falls back to the defaults (claim events off, everything else on).
create or replace function public.push_event_enabled(p_user uuid, p_event text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  with prefs as (
    select coalesce(
      (select p.notification_preferences from public.profiles p where p.id = p_user),
      '{}'::jsonb) as j
  )
  select
    (case when jsonb_typeof(j -> 'globalEnabled') = 'boolean'
          then (j ->> 'globalEnabled')::boolean else true end)
    and
    (case when jsonb_typeof(j -> 'events' -> p_event -> 'enabled') = 'boolean'
          then (j -> 'events' -> p_event ->> 'enabled')::boolean
          else p_event not in ('item_claimed', 'item_unclaimed') end)
  from prefs;
$$;

-- Deletes tokens that Expo reported as DeviceNotRegistered and forgets
-- requests whose tickets have been read (or will never arrive).
create or replace function public.prune_dead_push_tokens()
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  r record;
begin
  -- skip locked: concurrent pushes each handle different requests instead
  -- of waiting on one another.
  for r in
    select s.request_id, s.tokens, resp.status_code, resp.content
    from public.push_sends s
    join net._http_response resp on resp.id = s.request_id
    order by s.request_id
    for update of s skip locked
  loop
    begin
      if r.status_code = 200 then
        delete from public.push_tokens
        where token in (
          select r.tokens[t.ord::int]
          from jsonb_array_elements(r.content::jsonb -> 'data') with ordinality as t(ticket, ord)
          where t.ticket -> 'details' ->> 'error' = 'DeviceNotRegistered'
        );
      end if;
    exception when others then
      raise warning 'prune_dead_push_tokens: unreadable response %: %', r.request_id, sqlerrm;
    end;
    delete from public.push_sends where request_id = r.request_id;
  end loop;

  delete from public.push_sends
  where request_id in (
    select request_id from public.push_sends
    where created_at < now() - interval '1 day'
    for update skip locked
  );
end;
$$;

-- Sends one notification to every device of the given users who allow the
-- event. Kind, channel and sound follow DEFAULT_EVENT_CONFIGS.
create or replace function public.send_push(
  p_recipients uuid[],
  p_event text,
  p_title text,
  p_body text,
  p_data jsonb
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_kind text;
  v_tokens text[];
  v_chunk text[];
  v_messages jsonb;
  v_request bigint;
begin
  begin
    perform public.prune_dead_push_tokens();
  exception when others then
    raise warning 'send_push: pruning failed: %', sqlerrm;
  end;

  v_kind := case p_event
    when 'friend_request_received' then 'urgent'
    when 'new_message' then 'urgent'
    when 'item_claimed' then 'silent'
    when 'item_unclaimed' then 'silent'
    else 'standard'
  end;

  select coalesce(array_agg(t.token order by t.token), '{}')
  into v_tokens
  from public.push_tokens t
  where t.user_id = any (p_recipients)
    and public.push_event_enabled(t.user_id, p_event);

  if cardinality(v_tokens) = 0 then
    return;
  end if;

  -- Expo accepts up to 100 messages per request.
  for i in 0 .. (cardinality(v_tokens) - 1) / 100 loop
    v_chunk := v_tokens[i * 100 + 1 : i * 100 + 100];

    select jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
             'to', u.tok,
             'title', p_title,
             'body', p_body,
             'data', p_data || jsonb_build_object('notificationKind', v_kind, 'source', 'push'),
             'channelId', 'giftlist_' || v_kind,
             'sound', case when v_kind = 'silent' then null else 'default' end,
             'priority', case when v_kind = 'urgent' then 'high' else 'default' end
           )) order by u.ord)
    into v_messages
    from unnest(v_chunk) with ordinality as u(tok, ord);

    v_request := net.http_post(
      url := 'https://exp.host/--/api/v2/push/send',
      body := v_messages,
      headers := jsonb_build_object(
        'Content-Type', 'application/json',
        'Accept', 'application/json'
      )
    );

    insert into public.push_sends (request_id, tokens) values (v_request, v_chunk);
  end loop;
end;
$$;

-- Triggers -------------------------------------------------------------------
-- Each mirrors a handler in src/services/notificationListener.ts. A failure
-- is logged and swallowed so it can never block the user's change.

create or replace function public.push_on_friends()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' and new.status = 'pending' then
    perform public.send_push(
      array[new.addressee_id],
      'friend_request_received',
      'New Friend Request',
      public.push_display_name(new.requester_id) || ' sent you a friend request.',
      jsonb_build_object('eventType', 'friend_request_received', 'friendRowId', new.id)
    );
  elsif tg_op = 'UPDATE' and new.status = 'accepted' and old.status is distinct from 'accepted' then
    perform public.send_push(
      array[new.requester_id],
      'friend_request_accepted',
      'Friend Request Accepted',
      public.push_display_name(new.addressee_id) || ' accepted your friend request!',
      jsonb_build_object('eventType', 'friend_request_accepted', 'friendRowId', new.id)
    );
  end if;
  return null;
exception when others then
  raise warning 'push_on_friends: %', sqlerrm;
  return null;
end;
$$;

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

create or replace function public.push_on_item()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_list record;
  v_recipients uuid[];
  v_title text;
begin
  select l.id, l.title, l.owner_id, l.is_private, l.is_archived
  into v_list
  from public.lists l
  where l.id = new.list_id;

  if not found or coalesce(v_list.is_private, false) or coalesce(v_list.is_archived, false) then
    return null;
  end if;

  select array_agg(m.user_id)
  into v_recipients
  from public.list_members m
  where m.list_id = new.list_id
    and m.role = 'member'
    and m.user_id is distinct from new.owner_id
    and m.user_id is distinct from v_list.owner_id;

  if v_recipients is null then
    return null;
  end if;

  v_title := public.push_clip(coalesce(v_list.title, 'Gift List'));
  perform public.send_push(
    v_recipients,
    'shared_list_item_added',
    'New Gift on ' || v_title,
    public.push_display_name(v_list.owner_id) || ' added "'
      || public.push_clip(coalesce(new.name, 'New item')) || '" to ' || v_title || '.',
    jsonb_build_object(
      'eventType', 'shared_list_item_added',
      'listId', v_list.id,
      'ownerId', v_list.owner_id,
      'itemId', new.id
    )
  );
  return null;
exception when others then
  raise warning 'push_on_item: %', sqlerrm;
  return null;
end;
$$;

create or replace function public.push_on_list_member()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_list record;
begin
  select l.id, l.title, l.owner_id
  into v_list
  from public.lists l
  where l.id = new.list_id;

  if not found or new.user_id is not distinct from v_list.owner_id then
    return null;
  end if;

  perform public.send_push(
    array[v_list.owner_id],
    'list_member_joined',
    'New List Member',
    public.push_display_name(new.user_id) || ' joined your list "'
      || public.push_clip(coalesce(v_list.title, 'Gift List')) || '".',
    jsonb_build_object('eventType', 'list_member_joined', 'listId', v_list.id, 'ownerId', v_list.owner_id)
  );
  return null;
exception when others then
  raise warning 'push_on_list_member: %', sqlerrm;
  return null;
end;
$$;

-- Claims: tell the other givers on the list. Never the list owner (no
-- spoilers) and never the person who claimed or unclaimed.
create or replace function public.push_on_claim()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_claim record;
  v_item record;
  v_recipients uuid[];
  v_event text;
  v_list_title text;
  v_item_name text;
begin
  if tg_op = 'INSERT' then
    v_claim := new;
    v_event := 'item_claimed';
  else
    v_claim := old;
    v_event := 'item_unclaimed';
  end if;

  -- Skips claims removed because their item or list was deleted.
  select i.id, i.name, l.id as list_id, l.title, l.owner_id
  into v_item
  from public.items i
  join public.lists l on l.id = i.list_id
  where i.id = v_claim.item_id;

  if not found then
    return null;
  end if;

  select array_agg(m.user_id)
  into v_recipients
  from public.list_members m
  where m.list_id = v_item.list_id
    and m.role = 'member'
    and m.user_id is distinct from v_item.owner_id
    and m.user_id is distinct from v_claim.list_owner_id
    and m.user_id is distinct from v_claim.claimed_by;

  if v_recipients is null then
    return null;
  end if;

  v_list_title := public.push_clip(coalesce(v_item.title, 'Gift List'));
  v_item_name := public.push_clip(coalesce(v_item.name, 'Gift Item'));

  perform public.send_push(
    v_recipients,
    v_event,
    case when v_event = 'item_claimed'
      then 'Item Claimed on ' || v_list_title
      else 'Item Available on ' || v_list_title end,
    case when v_event = 'item_claimed'
      then 'Someone claimed "' || v_item_name || '" on ' || v_list_title || '.'
      else '"' || v_item_name || '" on ' || v_list_title || ' is available again.' end,
    jsonb_build_object(
      'eventType', v_event,
      'listId', v_item.list_id,
      'ownerId', v_item.owner_id,
      'itemId', v_claim.item_id
    )
  );
  return null;
exception when others then
  raise warning 'push_on_claim: %', sqlerrm;
  return null;
end;
$$;

drop trigger if exists push_on_friends on public.friends;
create trigger push_on_friends
  after insert or update of status on public.friends
  for each row execute function public.push_on_friends();

drop trigger if exists push_on_message on public.messages;
create trigger push_on_message
  after insert on public.messages
  for each row execute function public.push_on_message();

drop trigger if exists push_on_item on public.items;
create trigger push_on_item
  after insert on public.items
  for each row execute function public.push_on_item();

drop trigger if exists push_on_list_member on public.list_members;
create trigger push_on_list_member
  after insert on public.list_members
  for each row execute function public.push_on_list_member();

drop trigger if exists push_on_claim on public.claims;
create trigger push_on_claim
  after insert or delete on public.claims
  for each row execute function public.push_on_claim();

-- Permissions ----------------------------------------------------------------
-- Only the two app-facing functions may be called by users. Everything else
-- (especially send_push, which could message anyone) is internal.

revoke all on function public.register_push_token(text, text) from public, anon;
grant execute on function public.register_push_token(text, text) to authenticated;
revoke all on function public.unregister_push_token(text) from public, anon;
grant execute on function public.unregister_push_token(text) to authenticated;

revoke all on function public.push_clip(text) from public, anon, authenticated;
revoke all on function public.push_display_name(uuid) from public, anon, authenticated;
revoke all on function public.push_event_enabled(uuid, text) from public, anon, authenticated;
revoke all on function public.prune_dead_push_tokens() from public, anon, authenticated;
revoke all on function public.send_push(uuid[], text, text, text, jsonb) from public, anon, authenticated;
revoke all on function public.push_on_friends() from public, anon, authenticated;
revoke all on function public.push_on_message() from public, anon, authenticated;
revoke all on function public.push_on_item() from public, anon, authenticated;
revoke all on function public.push_on_list_member() from public, anon, authenticated;
revoke all on function public.push_on_claim() from public, anon, authenticated;

commit;
