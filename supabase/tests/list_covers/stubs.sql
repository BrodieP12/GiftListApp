-- Stand-ins for the live schema 018 changes, as it was on 2026-12-14. See run.sh.
do $$ begin
  if not exists (select 1 from pg_roles where rolname = 'anon') then
    create role anon; create role authenticated; create role service_role bypassrls;
  end if;
end $$;
create schema storage;
create table storage.objects (id uuid primary key default gen_random_uuid(), bucket_id text, name text);
grant usage on schema public to anon, authenticated, service_role;

create table public.lists (id uuid primary key default gen_random_uuid(), title text not null,
  updated_at timestamptz);
grant all on public.lists to anon, authenticated, service_role;
-- 017 alters items, so it needs the table.
create table public.items (id uuid primary key default gen_random_uuid(), name text not null,
  image_uri text, price numeric, description text not null default '', url text,
  substitutions boolean not null default false, updated_at timestamptz);
create function public.stamp_item_updated_at() returns trigger language plpgsql as $$ begin return new; end $$;

insert into storage.objects (bucket_id, name) values ('item-images', 'u1/cover.jpg');
insert into public.lists (title) values ('Birthday');
