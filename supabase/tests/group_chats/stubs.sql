-- What 025 needs beyond push_notifications/stubs.sql: the conversations
-- table, the participant key, and item prices and photos.
create table public.conversations (id uuid primary key default gen_random_uuid(), created_at timestamptz default now());
alter table public.conversation_participants add primary key (conversation_id, user_id);
alter table public.items add column price numeric, add column image_uri text;
alter table public.messages add column created_at timestamptz default now();
grant usage on schema public to authenticated, service_role;
