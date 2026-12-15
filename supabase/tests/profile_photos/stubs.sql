-- Stand-ins for the live schema 016 changes, as it was on 2026-12-14. See run.sh.
do $$ begin
  if not exists (select 1 from pg_roles where rolname = 'anon') then
    create role anon; create role authenticated; create role service_role bypassrls;
  end if;
end $$;
create schema auth;
create table auth.users (id uuid primary key);
create function auth.jwt() returns jsonb language sql stable
  as $$ select coalesce(nullif(current_setting('test.jwt', true), ''), '{}')::jsonb $$;
grant usage on schema auth to anon, authenticated, service_role;
grant execute on function auth.jwt() to anon, authenticated, service_role;
create schema storage;
create table storage.buckets (id text primary key, name text not null, public boolean default false);

create table public.profiles (id uuid primary key references auth.users on delete cascade,
  email text, display_name text, photo_url text,
  is_premium boolean default false, is_minor boolean default false, parent_email text);
grant usage on schema public to anon, authenticated, service_role;
grant all on public.profiles to anon, authenticated, service_role;

-- 010's trigger, as live.
create or replace function public.protect_profile_flags()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  account_email text := nullif(auth.jwt() ->> 'email', '');
begin
  if current_user not in ('anon', 'authenticated') then
    return new;
  end if;

  if tg_op = 'INSERT' then
    new.is_premium := false;
    new.email := coalesce(account_email, new.email);
    return new;
  end if;

  new.is_premium := old.is_premium;
  new.email := coalesce(account_email, old.email);
  if old.is_minor then
    new.is_minor := true;
    new.parent_email := coalesce(nullif(old.parent_email, ''), new.parent_email);
  end if;
  return new;
end $$;
create trigger protect_profile_flags
  before insert or update on public.profiles
  for each row execute function public.protect_profile_flags();
