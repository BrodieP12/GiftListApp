-- Undoes 021_update_push.sql: no more update pushes, and phones' saved app
-- versions are dropped. register_push_token goes back to two arguments, so
-- roll the app back first: builds that send the version would fail to
-- register for push (their other notifications keep working).

begin;

drop trigger if exists push_on_app_version on public.app_config;
drop function if exists public.push_on_app_version();
drop function if exists public.send_app_update_push(text, text, text, text);
drop function if exists public.register_push_token(text, text, text);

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
revoke all on function public.register_push_token(text, text) from public, anon;
grant execute on function public.register_push_token(text, text) to authenticated;

drop function if exists public.push_version_parts(text);
alter table public.push_tokens drop column if exists app_version;

commit;
