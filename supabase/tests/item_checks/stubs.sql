-- What 022 needs beyond push_notifications/stubs.sql: item links and the
-- item read rules from 001 (members and the owner can see a list's items).
alter table public.items add column url text;

grant usage on schema public to authenticated, service_role;
grant select on public.items, public.lists, public.list_members to authenticated;

alter table public.items enable row level security;
create policy "List members can view items" on public.items for select using (
  exists (select 1 from public.list_members where list_id = items.list_id and user_id = auth.uid()));
create policy "List owner can manage items" on public.items for all using (
  exists (select 1 from public.lists where id = items.list_id and owner_id = auth.uid()));

-- Lets the tests read the recorded pushes while acting as the Edge Functions.
grant usage on schema net to service_role;
grant select on net.calls to service_role;
-- As on Supabase, the service role can use every table.
alter default privileges in schema public grant all on tables to service_role;
-- ...and skips row-level security, as Supabase's service_role does.
alter role service_role bypassrls;

-- Storage, for 023's retailer-icons bucket.
create schema storage;
create table storage.buckets (id text primary key, name text, public boolean,
  file_size_limit bigint, allowed_mime_types text[]);

-- App settings, for 032's search allowance.
create table if not exists public.app_config (key text primary key, value jsonb);
