-- Stand-ins for the live schema 020 changes, as it was on 2026-12-16. See run.sh.
do $$ begin
  if not exists (select 1 from pg_roles where rolname = 'anon') then
    create role anon; create role authenticated; create role service_role bypassrls;
  end if;
end $$;
grant usage on schema public to anon, authenticated, service_role;

create table public.items (id uuid primary key default gen_random_uuid(),
  name text not null, image_uri text, image_urls text[] not null default '{}',
  price numeric, description text not null default '',
  url text, substitutions boolean not null default false,
  created_at timestamptz not null default now(), updated_at timestamptz);
grant all on public.items to anon, authenticated, service_role;

-- 017's trigger, as live.
create or replace function public.stamp_item_updated_at()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if (new.name, new.description, new.price, new.url, new.image_uri, new.image_urls, new.substitutions)
     is distinct from
     (old.name, old.description, old.price, old.url, old.image_uri, old.image_urls, old.substitutions) then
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

-- An item from before 020.
insert into public.items (id, name, updated_at) values
  ('00000000-0000-0000-0000-00000000000a', 'Old item', '2026-01-01T00:00:00Z');
