-- Stand-ins for the Supabase schema 015 relies on. See run.sh.
do $$ begin
  if not exists (select 1 from pg_roles where rolname = 'anon') then
    create role anon; create role authenticated; create role service_role bypassrls;
  end if;
end $$;
create schema auth;
create table auth.users (id uuid primary key);
create schema storage;
create table storage.buckets (id text primary key, name text not null, public boolean default false);
grant usage on schema public to anon, authenticated, service_role;
-- Supabase grants the API roles everything on new public tables by default.
alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
