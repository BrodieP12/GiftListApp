-- 018_list_cover_photos.sql
--
-- A cover photo per list, so people can tell their lists apart.
--
-- lists.cover_photo_url: the list's photo, or null. Like item photos, the app
-- (anon / authenticated) may only set it to a file in this project's
-- item-images bucket (item_photos_are_stored, migration 017): the photo is
-- uploaded through the moderation Edge Function first. Clearing it is always
-- allowed. Only the list's owner can change a list (existing RLS), and
-- members can see it. Admin code is not limited.
--
-- Safe for every shipped app: older apps never read or write the column.
--
-- Undo: supabase/rollbacks/018_rollback.sql

begin;

alter table public.lists add column if not exists cover_photo_url text;

alter table public.lists drop constraint if exists lists_cover_photo_url_length;
alter table public.lists add constraint lists_cover_photo_url_length
  check (char_length(coalesce(cover_photo_url, '')) <= 2048);

comment on column public.lists.cover_photo_url is
  'The list''s cover photo (a file in item-images, uploaded through moderation), or null.';

create or replace function public.check_list_cover_photo()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  -- Nested: only the app's roles may (and need to) call the check.
  if current_user in ('anon', 'authenticated')
     and new.cover_photo_url is not null
     and (tg_op = 'INSERT' or new.cover_photo_url is distinct from old.cover_photo_url) then
    if not public.item_photos_are_stored(array[new.cover_photo_url]) then
      raise exception 'List photos must be uploaded through the app.'
        using errcode = '22023';
    end if;
  end if;
  return new;
end;
$$;
revoke all on function public.check_list_cover_photo() from public, anon, authenticated;

drop trigger if exists lists_check_cover_photo on public.lists;
create trigger lists_check_cover_photo
  before insert or update on public.lists
  for each row execute function public.check_list_cover_photo();

commit;
