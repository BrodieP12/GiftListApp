-- 021_update_push.sql
--
-- Push notifications when a new version of GiftList is ready.
--
-- - push_tokens.app_version: the app version each phone last reported when
--   it registered for push (it registers on every launch). Builds from
--   before this change don't send it, so their rows stay null and they get
--   no update pushes until they run a build or OTA update that does.
-- - register_push_token(): takes the version as an optional third argument.
--   Older builds still call it with two.
-- - send_app_update_push(kind, version, title, body): sends to Android
--   phones whose owners haven't turned off "App Updates" (or all
--   notifications):
--     'store': phones on an older version than `version`. Fired by the
--              trigger below when app_config's latest_version goes up.
--     'ota':   phones on exactly `version`, the only ones an over-the-air
--              update for that version reaches. Called by the "Publish OTA
--              update" workflow when its "Notify users" box is ticked.
--   Returns how many phones it sent to.
-- - push_on_app_version: raising latest_version in app_config (the step that
--   says a Play release is live) sends the 'store' push.
--
-- Safe for every shipped app: older builds keep registering with two
-- arguments and ignore pushes they don't understand (tapping just opens the
-- app).
--
-- Undo: supabase/rollbacks/021_rollback.sql

begin;

alter table public.push_tokens add column if not exists app_version text;

-- "1.0.21" -> {1,0,21,0}. Padded to four parts so 1.0 and 1.0.0 compare
-- equal; null for anything that isn't a plain version (a leading "v" is
-- allowed, as in UpdateService.compareSemver).
create or replace function public.push_version_parts(p_version text)
returns int[]
language sql
immutable
set search_path = ''
as $$
  select case
    when ltrim(btrim(p_version), 'vV') ~ '^[0-9]{1,6}(\.[0-9]{1,6}){0,3}$' then
      array(
        select coalesce((string_to_array(ltrim(btrim(p_version), 'vV'), '.'))[i]::int, 0)
        from generate_series(1, 4) as i
        order by i
      )
  end;
$$;

-- Same as 011, plus the app version. Two-argument calls from older builds
-- still resolve here and leave the version unknown.
drop function if exists public.register_push_token(text, text);
create or replace function public.register_push_token(
  p_token text,
  p_platform text default null,
  p_app_version text default null
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := auth.uid();
  v_version text;
begin
  if uid is null then
    raise exception 'Not signed in';
  end if;
  if p_token is null
     or length(p_token) > 200
     or p_token !~ '^Expo(nent)?PushToken\[[^]]+\]$' then
    raise exception 'Invalid push token';
  end if;

  -- An unreadable version is stored as unknown rather than refusing the token.
  v_version := case
    when public.push_version_parts(p_app_version) is not null then ltrim(btrim(p_app_version), 'vV')
  end;

  insert into public.push_tokens (token, user_id, platform, app_version)
  values (p_token, uid, coalesce(nullif(left(p_platform, 20), ''), 'unknown'), v_version)
  on conflict (token) do update
    set user_id = excluded.user_id,
        platform = excluded.platform,
        app_version = excluded.app_version,
        updated_at = now();
end;
$$;

create or replace function public.send_app_update_push(
  p_kind text,
  p_version text,
  p_title text,
  p_body text
)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_target int[] := public.push_version_parts(p_version);
  v_tokens text[];
  v_chunk text[];
  v_messages jsonb;
  v_request bigint;
  v_data jsonb;
begin
  if p_kind is null or p_kind not in ('store', 'ota') then
    raise exception 'send_app_update_push: kind must be store or ota, not %', p_kind;
  end if;
  if v_target is null then
    raise exception 'send_app_update_push: % is not a version', p_version;
  end if;
  if nullif(btrim(p_title), '') is null or nullif(btrim(p_body), '') is null then
    raise exception 'send_app_update_push: title and body are required';
  end if;

  begin
    perform public.prune_dead_push_tokens();
  exception when others then
    raise warning 'send_app_update_push: pruning failed: %', sqlerrm;
  end;

  -- Android only: the store link and OTA channel are Android's.
  select coalesce(array_agg(t.token order by t.token), '{}')
  into v_tokens
  from public.push_tokens t
  where t.platform = 'android'
    and t.app_version is not null
    and case p_kind
          when 'store' then public.push_version_parts(t.app_version) < v_target
          else public.push_version_parts(t.app_version) = v_target
        end
    and public.push_event_enabled(t.user_id, 'app_update');

  if cardinality(v_tokens) = 0 then
    return 0;
  end if;

  v_data := jsonb_build_object(
    'eventType', 'app_update',
    'updateKind', p_kind,
    'version', array_to_string(v_target[1:3], '.'),
    'notificationKind', 'standard',
    'source', 'push'
  );

  -- Expo accepts up to 100 messages per request.
  for i in 0 .. (cardinality(v_tokens) - 1) / 100 loop
    v_chunk := v_tokens[i * 100 + 1 : i * 100 + 100];

    select jsonb_agg(jsonb_build_object(
             'to', u.tok,
             'title', public.push_clip(p_title),
             'body', public.push_clip(p_body),
             'data', v_data,
             'channelId', 'giftlist_standard',
             'sound', 'default',
             'priority', 'default'
           ) order by u.ord)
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

  return cardinality(v_tokens);
end;
$$;

-- Raising latest_version in app_config tells everyone on an older version.
-- Lowering it, or editing anything else in the row, sends nothing. A failed
-- send never blocks the change.
create or replace function public.push_on_app_version()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_new text := new.value ->> 'latest_version';
  v_old text := old.value ->> 'latest_version';
  v_display text;
begin
  if new.key <> 'app_version'
     or public.push_version_parts(v_new) is null
     or public.push_version_parts(v_new) <= coalesce(public.push_version_parts(v_old), '{0,0,0,0}') then
    return null;
  end if;

  v_display := ltrim(btrim(v_new), 'vV');
  begin
    perform public.send_app_update_push(
      'store',
      v_display,
      'GiftList ' || v_display || ' is out',
      'Tap to update and see what''s new.'
    );
  exception when others then
    raise warning 'push_on_app_version: %', sqlerrm;
  end;
  return null;
end;
$$;

drop trigger if exists push_on_app_version on public.app_config;
create trigger push_on_app_version
  after update of value on public.app_config
  for each row execute function public.push_on_app_version();

revoke all on function public.push_version_parts(text) from public, anon, authenticated;
revoke all on function public.register_push_token(text, text, text) from public, anon;
grant execute on function public.register_push_token(text, text, text) to authenticated;
revoke all on function public.send_app_update_push(text, text, text, text) from public, anon, authenticated;
revoke all on function public.push_on_app_version() from public, anon, authenticated;

commit;
