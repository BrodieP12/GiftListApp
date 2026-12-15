-- 016_profile_photos.sql
--
-- Profile photos.
--
-- 1. Storage bucket `profile-photos` (public read, like item-images): each
--    user's photo at `<userId>/<uuid>.<ext>`. Only the profile-photo Edge
--    Function writes to it (service_role, after the photo passes
--    moderation); no storage policy lets the app write, list or delete.
-- 2. profiles.photo_url: the app (anon / authenticated) can no longer set
--    it. It starts empty and keeps its stored value on every edit by the app,
--    so the only way to change it is the profile-photo function, and every
--    profile photo has passed moderation. Admin code (service_role,
--    dashboard) is not limited. Before this, the app could write any URL
--    there; no shipped app ever did (all photo_url values were empty on
--    2026-12-14), and older apps that send it back unchanged are unaffected.
--
-- The rest of protect_profile_flags is as in 010.
--
-- Undo: supabase/rollbacks/016_rollback.sql

begin;

insert into storage.buckets (id, name, public)
values ('profile-photos', 'profile-photos', true)
on conflict (id) do nothing;

create or replace function public.protect_profile_flags()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  account_email text := nullif(auth.jwt() ->> 'email', '');
begin
  if current_user not in ('anon', 'authenticated') then
    return new;
  end if;

  if tg_op = 'INSERT' then
    new.is_premium := false;
    new.email := coalesce(account_email, new.email);
    new.photo_url := null;
    return new;
  end if;

  new.is_premium := old.is_premium;
  new.email := coalesce(account_email, old.email);
  new.photo_url := old.photo_url;
  if old.is_minor then
    new.is_minor := true;
    new.parent_email := coalesce(nullif(old.parent_email, ''), new.parent_email);
  end if;
  return new;
end $$;

commit;
