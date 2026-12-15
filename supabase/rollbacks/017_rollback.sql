-- Undoes 017_item_photo_carousel.sql: items go back to one photo (image_uri,
-- which already holds each item's cover); their other photos are dropped
-- from the items (the files stay in item-images). Roll back the app first:
-- versions that write image_urls fail to save items without it.

begin;

drop trigger if exists items_sync_images on public.items;
drop function if exists public.sync_item_images();
drop function if exists public.item_photos_are_stored(text[]);
alter table public.items drop constraint if exists items_image_urls_limit;

-- stamp_item_updated_at as in 013 (before the column it reads goes).
create or replace function public.stamp_item_updated_at()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if (new.name, new.description, new.price, new.url, new.image_uri, new.substitutions)
     is distinct from
     (old.name, old.description, old.price, old.url, old.image_uri, old.substitutions) then
    new.updated_at := now();
  else
    new.updated_at := old.updated_at;
  end if;
  return new;
end;
$$;

alter table public.items drop column if exists image_urls;

commit;
