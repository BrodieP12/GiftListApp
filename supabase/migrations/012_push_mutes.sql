-- 012_push_mutes.sql
--
-- Makes push notifications respect mutes, and lets the app remove all of a
-- user's devices at once.
--
-- - push_muted(): true when the recipient muted the list or chat a
--   notification is about (profiles.notification_preferences.mutedListIds /
--   mutedConversationIds, set by the mute bells and the Notification
--   Preferences screen). Chats are 1:1, so muting a chat mutes that person's
--   messages.
-- - send_push(): same as 011, plus skips muted recipients.
-- - unregister_my_push_tokens(): called by the app when the `notifications`
--   flag is turned off for the user.
--
-- Safe for every shipped app: older builds never mute anything server-side
-- and never call the new function.
--
-- Undo: supabase/rollbacks/012_rollback.sql

begin;

create or replace function public.push_muted(p_user uuid, p_data jsonb)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce((
    select (jsonb_typeof(j -> 'mutedListIds') = 'array'
            and j -> 'mutedListIds' ? (p_data ->> 'listId'))
        or (jsonb_typeof(j -> 'mutedConversationIds') = 'array'
            and j -> 'mutedConversationIds' ? (p_data ->> 'conversationId'))
    from (select p.notification_preferences as j from public.profiles p where p.id = p_user) s
  ), false);
$$;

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
    and public.push_event_enabled(t.user_id, p_event)
    and not public.push_muted(t.user_id, p_data);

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

-- Removes every device of the signed-in user.
create or replace function public.unregister_my_push_tokens()
returns void
language sql
security definer
set search_path = ''
as $$
  delete from public.push_tokens where user_id = auth.uid();
$$;

revoke all on function public.push_muted(uuid, jsonb) from public, anon, authenticated;
revoke all on function public.send_push(uuid[], text, text, text, jsonb) from public, anon, authenticated;
revoke all on function public.unregister_my_push_tokens() from public, anon;
grant execute on function public.unregister_my_push_tokens() to authenticated;

commit;
