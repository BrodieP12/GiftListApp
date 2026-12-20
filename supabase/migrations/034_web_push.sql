-- 034_web_push.sql
--
-- Push notifications for the web version (docs/WEB_APP.md), including
-- iPhone home-screen apps. Same events, wording, preferences and mutes as the
-- phone pushes; only delivery differs:
--
-- - Browsers subscribe with the push service of their maker (Apple, Google,
--   Mozilla, Microsoft). The app saves each subscription with
--   register_web_push; logging out removes it.
-- - send_push (011, 012) now also queues one message per web subscription in
--   web_push_queue and asks the web-push Edge Function to send them. Web push
--   messages must be encrypted for each browser and signed, which Postgres
--   can't do; the function does (supabase/functions/web-push).
-- - The signing (VAPID) key pair is made by that function the first time it's
--   needed and kept in Vault (web_push_vapid_public, web_push_vapid_private).
--   Nothing to set up by hand. Replacing it breaks every saved subscription
--   until each browser opens the app again.
-- - The function is called with pg_net, at project_url, with the scheduler's
--   cron_secret (both already in Vault, see supabase/later/
--   schedule_item_checks.sql). Without them, messages wait in the queue and go
--   out with the next notification once they're set; after a day they're
--   dropped.
--
-- Undo: supabase/rollbacks/034_rollback.sql

begin;

create table if not exists public.web_push_subscriptions (
  endpoint text primary key,
  user_id uuid not null references auth.users (id) on delete cascade,
  p256dh text not null,
  auth text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists web_push_subscriptions_user_id_idx on public.web_push_subscriptions (user_id);
alter table public.web_push_subscriptions enable row level security;
revoke all on table public.web_push_subscriptions from anon, authenticated;

-- Messages waiting for the web-push function. It takes them out as it sends.
create table if not exists public.web_push_queue (
  id bigint generated always as identity primary key,
  endpoint text not null references public.web_push_subscriptions (endpoint) on delete cascade,
  message jsonb not null,
  urgency text not null default 'normal' check (urgency in ('low', 'normal', 'high')),
  created_at timestamptz not null default now()
);
create index if not exists web_push_queue_endpoint_idx on public.web_push_queue (endpoint);
alter table public.web_push_queue enable row level security;
revoke all on table public.web_push_queue from anon, authenticated;

-- Only the browsers' push services, so the function never posts anywhere
-- else. Keep in step with isPushServiceEndpoint (supabase/functions/_shared/
-- webPush.ts).
create or replace function public.web_push_endpoint_ok(p_endpoint text)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select coalesce(
    length(p_endpoint) <= 1024
    and p_endpoint ~ '^https://(web\.push\.apple\.com|fcm\.googleapis\.com|updates\.push\.services\.mozilla\.com|[a-z0-9-]+\.notify\.windows\.com)/[!-~]*$',
    false
  );
$$;

-- Saves this browser's subscription for the signed-in user (moving it from
-- whoever had it before, like register_push_token).
create or replace function public.register_web_push(p_endpoint text, p_p256dh text, p_auth text)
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
  if not public.web_push_endpoint_ok(p_endpoint) then
    raise exception 'Invalid push subscription';
  end if;
  -- base64url: a 65-byte P-256 public key and a 16-byte secret.
  if p_p256dh is null or p_p256dh !~ '^[A-Za-z0-9_-]{86,88}={0,2}$'
     or p_auth is null or p_auth !~ '^[A-Za-z0-9_-]{22,24}={0,2}$' then
    raise exception 'Invalid push subscription keys';
  end if;

  -- Someone else signed in on this browser: drop anything still queued for
  -- the previous account, so none of it reaches the new one.
  delete from public.web_push_queue q
  using public.web_push_subscriptions s
  where s.endpoint = p_endpoint and s.user_id <> uid and q.endpoint = s.endpoint;

  -- clock_timestamp, not now(): several saves in one transaction still get
  -- an order, which the 20-newest rule below relies on.
  insert into public.web_push_subscriptions (endpoint, user_id, p256dh, auth, created_at, updated_at)
  values (p_endpoint, uid, rtrim(p_p256dh, '='), rtrim(p_auth, '='), clock_timestamp(), clock_timestamp())
  on conflict (endpoint) do update
    set user_id = excluded.user_id,
        p256dh = excluded.p256dh,
        auth = excluded.auth,
        updated_at = clock_timestamp();

  -- Browsers make a new subscription now and then; keep someone's 20 newest.
  delete from public.web_push_subscriptions s
  where s.user_id = uid
    and s.endpoint in (
      select endpoint from public.web_push_subscriptions
      where user_id = uid
      order by updated_at desc, endpoint
      offset 20
    );
end;
$$;

create or replace function public.unregister_web_push(p_endpoint text)
returns void
language sql
security definer
set search_path = ''
as $$
  delete from public.web_push_subscriptions
  where endpoint = p_endpoint and user_id = auth.uid();
$$;

-- Removes every device of the signed-in user: phones (012) and now browsers.
create or replace function public.unregister_my_push_tokens()
returns void
language sql
security definer
set search_path = ''
as $$
  delete from public.push_tokens where user_id = auth.uid();
  delete from public.web_push_subscriptions where user_id = auth.uid();
$$;

-- The VAPID key pair as {publicKey, privateKey}, or null before the web-push
-- function has made one. Service role only.
create or replace function public.web_push_vapid_keys()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_public text;
  v_private text;
begin
  select s.decrypted_secret into v_public
  from vault.decrypted_secrets s where s.name = 'web_push_vapid_public' limit 1;
  select s.decrypted_secret into v_private
  from vault.decrypted_secrets s where s.name = 'web_push_vapid_private' limit 1;
  if v_public is null or v_private is null then
    return null;
  end if;
  return jsonb_build_object('publicKey', v_public, 'privateKey', v_private);
end;
$$;

-- Stores a newly made key pair unless one exists already (two first calls at
-- once: the first wins and both get its keys). Returns the stored pair.
create or replace function public.web_push_save_vapid_keys(p_public text, p_private text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_existing jsonb;
begin
  perform pg_advisory_xact_lock(hashtext('web_push_vapid_keys'));
  v_existing := public.web_push_vapid_keys();
  if v_existing is not null then
    return v_existing;
  end if;
  if p_public is null or p_public !~ '^[A-Za-z0-9_-]{87}$' or p_private is null or length(p_private) > 1000 then
    raise exception 'Invalid VAPID keys';
  end if;
  perform vault.create_secret(p_private, 'web_push_vapid_private', 'GiftList web push signing key (private). Made by the web-push Edge Function.');
  perform vault.create_secret(p_public, 'web_push_vapid_public', 'GiftList web push signing key (public).');
  return public.web_push_vapid_keys();
end;
$$;

-- Takes up to p_limit queued messages out of the queue for sending, with the
-- subscription keys each needs. Service role only.
create or replace function public.web_push_take(p_limit integer default 200)
returns table (
  id bigint,
  endpoint text,
  p256dh text,
  auth text,
  message jsonb,
  urgency text,
  created_at timestamptz
)
language sql
security definer
set search_path = ''
as $$
  with taken as (
    delete from public.web_push_queue q
    where q.id in (
      select id from public.web_push_queue
      order by id
      limit greatest(1, least(coalesce(p_limit, 200), 500))
      for update skip locked
    )
    returning q.id, q.endpoint, q.message, q.urgency, q.created_at
  )
  select t.id, t.endpoint, s.p256dh, s.auth, t.message, t.urgency, t.created_at
  from taken t
  join public.web_push_subscriptions s on s.endpoint = t.endpoint
  order by t.id;
$$;

-- Forgets subscriptions the push service says are gone (browser unsubscribed,
-- site data cleared, app removed from the home screen). Service role only.
create or replace function public.web_push_forget(p_endpoints text[])
returns void
language sql
security definer
set search_path = ''
as $$
  delete from public.web_push_subscriptions where endpoint = any (p_endpoints);
$$;

-- Asks the web-push function to send what's queued. Never fails the caller.
create or replace function public.poke_web_push()
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_url text;
  v_secret text;
begin
  select s.decrypted_secret into v_url
  from vault.decrypted_secrets s where s.name = 'project_url' limit 1;
  select s.decrypted_secret into v_secret
  from vault.decrypted_secrets s where s.name = 'cron_secret' limit 1;
  if v_url is null or v_secret is null then
    raise warning 'poke_web_push: project_url or cron_secret missing from Vault';
    return;
  end if;
  perform net.http_post(
    url := rtrim(v_url, '/') || '/functions/v1/web-push',
    body := '{}'::jsonb,
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-cron-secret', v_secret)
  );
exception when others then
  raise warning 'poke_web_push: %', sqlerrm;
end;
$$;

-- Sends one notification to every device of the given users who allow the
-- event: phones through Expo (as in 012), browsers through web-push.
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
  v_queued integer;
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

  -- Phones, through Expo (unchanged from 012).
  select coalesce(array_agg(t.token order by t.token), '{}')
  into v_tokens
  from public.push_tokens t
  where t.user_id = any (p_recipients)
    and public.push_event_enabled(t.user_id, p_event)
    and not public.push_muted(t.user_id, p_data);

  -- Expo accepts up to 100 messages per request. (No phones: the loop is
  -- skipped; 012 returned early here, but browsers may still need it.)
  for i in 0 .. ceil(cardinality(v_tokens) / 100.0)::int - 1 loop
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

  -- Browsers, through the web-push function. A failure here never stops the
  -- phone pushes above or the user's change.
  begin
    delete from public.web_push_queue where created_at < now() - interval '1 day';

    insert into public.web_push_queue (endpoint, message, urgency)
    select
      s.endpoint,
      jsonb_build_object(
        'title', p_title,
        'body', p_body,
        'data', p_data || jsonb_build_object('notificationKind', v_kind, 'source', 'push')
      ),
      case v_kind when 'urgent' then 'high' when 'silent' then 'low' else 'normal' end
    from public.web_push_subscriptions s
    where s.user_id = any (p_recipients)
      and public.push_event_enabled(s.user_id, p_event)
      and not public.push_muted(s.user_id, p_data)
    order by s.endpoint;
    get diagnostics v_queued = row_count;

    if v_queued > 0 then
      perform public.poke_web_push();
    end if;
  exception when others then
    raise warning 'send_push: web push failed: %', sqlerrm;
  end;
end;
$$;

revoke all on function public.web_push_endpoint_ok(text) from public, anon, authenticated;
revoke all on function public.register_web_push(text, text, text) from public, anon;
grant execute on function public.register_web_push(text, text, text) to authenticated;
revoke all on function public.unregister_web_push(text) from public, anon;
grant execute on function public.unregister_web_push(text) to authenticated;
revoke all on function public.unregister_my_push_tokens() from public, anon;
grant execute on function public.unregister_my_push_tokens() to authenticated;
revoke all on function public.web_push_vapid_keys() from public, anon, authenticated;
grant execute on function public.web_push_vapid_keys() to service_role;
revoke all on function public.web_push_save_vapid_keys(text, text) from public, anon, authenticated;
grant execute on function public.web_push_save_vapid_keys(text, text) to service_role;
revoke all on function public.web_push_take(integer) from public, anon, authenticated;
grant execute on function public.web_push_take(integer) to service_role;
revoke all on function public.web_push_forget(text[]) from public, anon, authenticated;
grant execute on function public.web_push_forget(text[]) to service_role;
revoke all on function public.poke_web_push() from public, anon, authenticated;
revoke all on function public.send_push(uuid[], text, text, text, jsonb) from public, anon, authenticated;

commit;
