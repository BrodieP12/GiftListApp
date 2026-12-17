-- What 030 needs beyond push_notifications/ and claim_stages/stubs.sql: the
-- item columns it shows and the under-13 marker from earlier migrations.
alter table public.items add column price numeric(10, 2), add column url text;
alter table public.profiles add column is_minor boolean default false;
-- Supabase Vault, where the inbound-email secret is kept.
create schema if not exists vault;
create table if not exists vault.decrypted_secrets (name text, decrypted_secret text);
