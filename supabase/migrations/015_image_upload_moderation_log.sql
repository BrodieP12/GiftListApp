-- 015_image_upload_moderation_log.sql
--
-- Tracking for every image upload attempt, and a place to review images that
-- failed moderation.
--
-- - public.image_uploads: one row per attempt, written only by Edge Functions
--   (service_role) through _shared/imageModeration.ts. No client can read or
--   write it; view it in the Supabase dashboard (Table Editor or SQL).
-- - Storage bucket `moderation-flagged` (private): a copy of each image that
--   Sightengine flagged, at `<userId>/<attempt id>.<ext>`, so a person can
--   look at it (dashboard > Storage) and judge whether it should have passed.
--   image_uploads.flagged_image_path points at it.
--
-- A user's rows go with their account (ON DELETE CASCADE); delete-account
-- removes their flagged copies.
--
-- Safe for every shipped app: no app reads or writes either directly.
--
-- Undo: supabase/rollbacks/015_rollback.sql

begin;

create table if not exists public.image_uploads (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  image_sha256 text,
  size_bytes integer not null,
  content_type text,
  source_page text not null default 'unknown',
  attempted_at timestamptz not null default now(),
  sightengine_response jsonb,
  moderation_result text not null,
  passed_moderation boolean,
  upload_succeeded boolean not null default false,
  flagged_image_path text,
  image_url text
);

comment on table public.image_uploads is
  'Every image upload attempt and its Sightengine moderation result. Written by Edge Functions only.';
comment on column public.image_uploads.user_id is 'The signed-in user who uploaded the image.';
comment on column public.image_uploads.image_sha256 is 'Hex SHA-256 of the bytes the server received (after the app compressed the photo).';
comment on column public.image_uploads.size_bytes is 'Size of the bytes the server received.';
comment on column public.image_uploads.source_page is 'App page the image was uploaded from, e.g. AddItem; unknown for older app versions.';
comment on column public.image_uploads.attempted_at is 'When the upload was attempted.';
comment on column public.image_uploads.sightengine_response is 'Sightengine''s full JSON answer; null if it was not checked.';
comment on column public.image_uploads.moderation_result is 'Plain words: Passed, Flagged: <reasons and scores>, or Not checked: <why>.';
comment on column public.image_uploads.passed_moderation is 'true = passed, false = flagged, null = not checked (Sightengine unavailable or image refused before the check).';
comment on column public.image_uploads.upload_succeeded is 'Whether the image was stored.';
comment on column public.image_uploads.flagged_image_path is 'Path of the flagged copy in the private moderation-flagged bucket.';
comment on column public.image_uploads.image_url is 'Public URL of the stored image, when it was stored.';

create index if not exists image_uploads_attempted_at_idx on public.image_uploads (attempted_at desc);
create index if not exists image_uploads_user_id_idx on public.image_uploads (user_id);

-- Edge Functions only: RLS with no policies denies anon and authenticated,
-- and service_role bypasses RLS.
alter table public.image_uploads enable row level security;
revoke all on public.image_uploads from anon, authenticated;

-- Private bucket: no storage policies, so only service_role (and the
-- dashboard) can read or write it.
insert into storage.buckets (id, name, public)
values ('moderation-flagged', 'moderation-flagged', false)
on conflict (id) do update set public = false;

commit;
