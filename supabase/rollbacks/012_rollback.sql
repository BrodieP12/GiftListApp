-- Undoes 012_push_mutes.sql: pushes ignore mutes again (send_push as in 011).

begin;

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

revoke all on function public.send_push(uuid[], text, text, text, jsonb) from public, anon, authenticated;

drop function if exists public.push_muted(uuid, jsonb);
drop function if exists public.unregister_my_push_tokens();

commit;
