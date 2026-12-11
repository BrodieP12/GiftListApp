-- Stand-ins for the Supabase pieces the push migration uses. See run.sh.
-- Minimal stand-ins for what Supabase provides.
do $$ begin if not exists (select 1 from pg_roles where rolname = 'anon') then create role anon; create role authenticated; create role service_role; end if; end $$;
create schema extensions;
create schema auth;
create table auth.users (id uuid primary key);
create function auth.uid() returns uuid language sql stable
  as $$ select nullif(current_setting('test.uid', true), '')::uuid $$;
grant usage on schema auth to anon, authenticated;

-- pg_net stand-in: records requests instead of sending them.
create schema net;
create table net.calls (id bigserial primary key, url text, body jsonb, headers jsonb);
create table net._http_response (id bigint, status_code int, content text);
create function net.http_post(url text, body jsonb default '{}', params jsonb default '{}',
  headers jsonb default '{}', timeout_milliseconds int default 5000)
returns bigint language plpgsql as $$
declare v bigint;
begin
  if current_setting('test.fail_http', true) = 'on' then raise exception 'pg_net is down'; end if;
  insert into net.calls (url, body, headers) values (url, body, headers) returning id into v;
  return v;
end $$;

-- Only the columns the migration uses.
create table public.profiles (id uuid primary key, display_name text, given_name text, family_name text,
  email text, notification_preferences jsonb);
create table public.friends (id uuid primary key default gen_random_uuid(), requester_id uuid, addressee_id uuid, status text);
create table public.conversation_participants (conversation_id uuid, user_id uuid);
create table public.messages (id uuid primary key default gen_random_uuid(), conversation_id uuid, sender_id uuid, content text);
create table public.lists (id uuid primary key default gen_random_uuid(), owner_id uuid, title text,
  is_private boolean default false, is_archived boolean default false);
create table public.list_members (list_id uuid references public.lists on delete cascade, user_id uuid, role text,
  primary key (list_id, user_id));
create table public.items (id uuid primary key default gen_random_uuid(), list_id uuid references public.lists on delete cascade,
  owner_id uuid, name text);
create table public.claims (item_id uuid primary key references public.items on delete cascade, list_id uuid,
  claimed_by uuid, list_owner_id uuid);
