-- 017_item_photo_carousel.sql
--
-- Several photos per item (shown as a carousel in the app).
--
-- 1. items.image_urls: the item's photos in order, at most 6. The first is the
--    cover. image_uri stays as a copy of the first photo, so app versions
--    from before this keep working:
--    - they read image_uri and show the cover,
--    - when they change or remove "the" photo (image_uri), that replaces or
--      removes the cover and the other photos stay.
--    New app versions write image_urls; image_uri follows it.
-- 2. Photos the app (anon / authenticated) puts on an item must be files in
--    this project's item-images bucket: a Supabase item-images URL whose file
--    exists in storage.objects. Only the moderation Edge Function writes to
--    that bucket, so every item photo has passed moderation. (All 70 item
--    photos on 2026-12-14 were such files.) Admin code is not limited.
-- 3. items.updated_at is also stamped when the photos change (013 stamped it
--    for image_uri only), so people who claimed an item see it was edited.
--
-- Undo: supabase/rollbacks/017_rollback.sql

begin;

alter table public.items add column if not exists image_urls text[] not null default '{}';

update public.items
set image_urls = array[image_uri]
where coalesce(image_uri, '') <> '' and cardinality(image_urls) = 0;

alter table public.items drop constraint if exists items_image_urls_limit;
alter table public.items add constraint items_image_urls_limit
  check (cardinality(image_urls) <= 6 and array_position(image_urls, null) is null);

comment on column public.items.image_urls is
  'The item''s photos in order (at most 6); the first is the cover and is copied to image_uri.';

-- Whether every URL is a file in this project's item-images bucket.
create or replace function public.item_photos_are_stored(urls text[])
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(bool_and(
    char_length(u) <= 2048
    and exists (
      select 1 from storage.objects o
      where o.bucket_id = 'item-images'
        and o.name = substring(u from
          '^(?:https://[a-z0-9]+\.supabase\.co|http://(?:127\.0\.0\.1|localhost):54321)/storage/v1/object/public/item-images/([A-Za-z0-9_./-]+)$')
    )
  ), true)
  from unnest(urls) as u;
$$;
-- The app's role runs the trigger below, so it may call this. It only tells
-- whether files exist in a public bucket.
revoke all on function public.item_photos_are_stored(text[]) from public;
grant execute on function public.item_photos_are_stored(text[]) to anon, authenticated;

create or replace function public.sync_item_images()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    if cardinality(new.image_urls) = 0 and coalesce(new.image_uri, '') <> '' then
      new.image_urls := array[new.image_uri];
    end if;
  elsif new.image_urls is distinct from old.image_urls then
    null; -- a current app wrote the photos; image_uri follows below
  elsif new.image_uri is distinct from old.image_uri then
    -- an older app changed its one photo: that is the cover
    new.image_urls := case
      when coalesce(new.image_uri, '') = '' then old.image_urls[2:]
      else (array[new.image_uri] || old.image_urls[2:])[1:6]
    end;
  end if;
  new.image_uri := new.image_urls[1];

  -- Nested: only the app's roles may (and need to) call the check.
  if current_user in ('anon', 'authenticated')
     and (tg_op = 'INSERT' or new.image_urls is distinct from old.image_urls) then
    if not public.item_photos_are_stored(new.image_urls) then
      raise exception 'Item photos must be uploaded through the app.'
        using errcode = '22023';
    end if;
  end if;
  return new;
end;
$$;
revoke all on function public.sync_item_images() from public, anon, authenticated;

-- Named to run before stamp_item_updated_at (triggers fire in name order).
drop trigger if exists items_sync_images on public.items;
create trigger items_sync_images
  before insert or update on public.items
  for each row execute function public.sync_item_images();

create or replace function public.stamp_item_updated_at()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if (new.name, new.description, new.price, new.url, new.image_uri, new.image_urls, new.substitutions)
     is distinct from
     (old.name, old.description, old.price, old.url, old.image_uri, old.image_urls, old.substitutions) then
    new.updated_at := now();
  else
    new.updated_at := old.updated_at;
  end if;
  return new;
end;
$$;

commit;
