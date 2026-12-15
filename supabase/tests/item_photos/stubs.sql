-- Stand-ins for the live schema 017 changes, as it was on 2026-12-14. See run.sh.
do $$ begin
  if not exists (select 1 from pg_roles where rolname = 'anon') then
    create role anon; create role authenticated; create role service_role bypassrls;
  end if;
end $$;
create schema storage;
create table storage.objects (id uuid primary key default gen_random_uuid(), bucket_id text, name text);
grant usage on schema public to anon, authenticated, service_role;

create table public.items (id uuid primary key default gen_random_uuid(),
  name text not null, image_uri text, price numeric, description text not null default '',
  url text, substitutions boolean not null default false,
  created_at timestamptz not null default now(), updated_at timestamptz);
grant all on public.items to anon, authenticated, service_role;

-- 013's trigger, as live.
create or replace function public.stamp_item_updated_at()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if (new.name, new.description, new.price, new.url, new.image_uri, new.substitutions)
     is distinct from
     (old.name, old.description, old.price, old.url, old.image_uri, old.substitutions) then
    new.updated_at := now();
  else
    new.updated_at := old.updated_at;
  end if;
  return new;
end;
$$;
create trigger stamp_item_updated_at
  before update on public.items
  for each row execute function public.stamp_item_updated_at();

-- Files in the bucket, and an item from before 017.
insert into storage.objects (bucket_id, name) values
  ('item-images', 'u1/a.jpg'), ('item-images', 'u1/b.jpg'), ('item-images', 'u1/c.jpg'),
  ('profile-photos', 'u1/p.jpg');
insert into public.items (id, name, image_uri) values
  ('00000000-0000-0000-0000-00000000000a', 'Old item',
   'https://proj.supabase.co/storage/v1/object/public/item-images/u1/a.jpg');
