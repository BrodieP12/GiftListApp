-- Included by each file here; checks print "ok: …".
set check_function_bodies = off;
\set ON_ERROR_STOP on
set client_min_messages = notice;
create or replace function pg_temp.check(ok boolean, what text) returns void language plpgsql as $$
begin
  if not coalesce(ok, false) then raise exception 'FAILED: %', what; end if;
  raise notice 'ok: %', what;
end $$;
create or replace function pg_temp.fails(sql text, expected text, what text) returns void language plpgsql as $$
begin
  begin
    execute sql;
  exception when others then
    if sqlerrm not like '%' || expected || '%' then
      raise exception 'FAILED: % (wrong error: %)', what, sqlerrm;
    end if;
    raise notice 'ok: %', what;
    return;
  end;
  raise exception 'FAILED: % (no error)', what;
end $$;
create or replace function pg_temp.as_user(p uuid) returns void language sql as $$
  select set_config('test.uid', p::text, false)
$$;
-- A chat's messages as the signed-in user reads them.
create or replace function pg_temp.texts(p_latest boolean default false) returns text[] language sql as $$
  select array_agg(content order by created_at)
  from public.read_messages(array['c1000000-0000-0000-0000-000000000001']::uuid[], p_latest)
$$;
