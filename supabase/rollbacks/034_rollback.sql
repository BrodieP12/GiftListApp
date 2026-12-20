-- Undoes 034_web_push.sql: no more web pushes; browsers' subscriptions and
-- queued messages are deleted. Phone pushes are unaffected (send_push and
-- unregister_my_push_tokens go back to 012's). The signing keys stay in
-- Vault, so redoing 034 keeps any subscription a browser makes again working;
-- delete web_push_vapid_public and web_push_vapid_private there by hand to
-- forget them too.
--
-- Turn the web version's notifications off first (docs/WEB_APP.md), or
-- browsers will keep failing to register.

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

create or replace function public.unregister_my_push_tokens()
returns void
language sql
security definer
set search_path = ''
as $$
  delete from public.push_tokens where user_id = auth.uid();
$$;

drop function if exists public.poke_web_push();
drop function if exists public.web_push_forget(text[]);
drop function if exists public.web_push_take(integer);
drop function if exists public.web_push_save_vapid_keys(text, text);
drop function if exists public.web_push_vapid_keys();
drop function if exists public.unregister_web_push(text);
drop function if exists public.register_web_push(text, text, text);
drop function if exists public.web_push_endpoint_ok(text);
drop table if exists public.web_push_queue;
drop table if exists public.web_push_subscriptions;

revoke all on function public.send_push(uuid[], text, text, text, jsonb) from public, anon, authenticated;
revoke all on function public.unregister_my_push_tokens() from public, anon;
grant execute on function public.unregister_my_push_tokens() to authenticated;

commit;
