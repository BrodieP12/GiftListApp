-- Undoes 018_list_cover_photos.sql: lists lose their cover photos (the files
-- stay in item-images). Roll back the app first: versions that read or write
-- cover_photo_url fail to load or save lists without it.

begin;

drop trigger if exists lists_check_cover_photo on public.lists;
drop function if exists public.check_list_cover_photo();
alter table public.lists drop constraint if exists lists_cover_photo_url_length;
alter table public.lists drop column if exists cover_photo_url;

commit;
