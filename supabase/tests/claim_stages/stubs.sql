-- What 024 needs beyond push_notifications/stubs.sql: the claim time from
-- migration 001, and authenticated access to call the app's function.
alter table public.claims add column claimed_at timestamptz default now();
grant usage on schema public to authenticated, service_role;
grant select on public.claims to authenticated;
