-- Tests for 017_item_photo_carousel. Each block raises on failure.
\set a 'https://proj.supabase.co/storage/v1/object/public/item-images/u1/a.jpg'
\set b 'https://proj.supabase.co/storage/v1/object/public/item-images/u1/b.jpg'
\set c 'https://proj.supabase.co/storage/v1/object/public/item-images/u1/c.jpg'
create temp table urls as select :'a'::text a, :'b'::text b, :'c'::text c;
grant select on urls to authenticated, service_role;

-- Existing photos were copied into image_urls.
do $$ begin
  if (select image_urls from public.items where name = 'Old item') <> array[(select a from urls)] then
    raise exception 'existing photo not copied to image_urls';
  end if;
end $$;

-- A current app saves several photos; image_uri follows the first.
set role authenticated;
insert into public.items (id, name, image_urls)
select '00000000-0000-0000-0000-00000000000b', 'New item', array[b, c, a] from urls;
reset role;
do $$ begin
  if (select image_uri from public.items where name = 'New item') <> (select b from urls) then
    raise exception 'image_uri does not follow the first photo';
  end if;
end $$;

-- An older app replaces "the" photo: the cover changes, the others stay...
set role authenticated;
update public.items set image_uri = (select c from urls) where name = 'New item';
reset role;
do $$ begin
  if (select image_urls from public.items where name = 'New item') <> (select array[c, c, a] from urls) then
    raise exception 'older app photo change did not replace the cover: %', (select image_urls from public.items where name = 'New item');
  end if;
end $$;
-- ...and removing it removes the cover only.
set role authenticated;
update public.items set image_uri = null where name = 'New item';
reset role;
do $$ begin
  if (select image_urls from public.items where name = 'New item') <> (select array[c, a] from urls)
     or (select image_uri from public.items where name = 'New item') <> (select c from urls) then
    raise exception 'older app photo removal wrong';
  end if;
end $$;

-- Photos from anywhere else are refused for the app...
do $$
declare bad text;
begin
  foreach bad in array array[
    'https://evil.example/x.jpg',
    'https://proj.supabase.co/storage/v1/object/public/item-images/u1/missing.jpg',
    'https://proj.supabase.co/storage/v1/object/public/profile-photos/u1/p.jpg',
    'https://proj.supabase.co/storage/v1/object/public/item-images/u1/a.jpg?x=1'
  ] loop
    set local role authenticated;
    begin
      update public.items set image_urls = array[bad] where name = 'Old item';
      raise exception 'accepted %', bad;
    exception when sqlstate '22023' then null;
    end;
    begin
      update public.items set image_uri = bad where name = 'Old item';
      raise exception 'older app path accepted %', bad;
    exception when sqlstate '22023' then null;
    end;
    reset role;
  end loop;
end $$;

-- ...but other edits to an item still save, and admin code isn't limited.
set role authenticated;
update public.items set name = 'Old item' where name = 'Old item';
reset role;
set role service_role;
update public.items set image_urls = array['https://elsewhere.example/x.jpg'] where name = 'Old item';
reset role;

-- At most 6 photos.
do $$ begin
  begin
    update public.items set image_urls = (select array[a, a, a, a, a, a, a] from urls) where name = 'New item';
    raise exception '7 photos accepted';
  exception when check_violation then null;
  end;
end $$;

-- Changing only the order of photos counts as an edit.
update public.items set updated_at = null where name = 'New item';
set role authenticated;
update public.items set image_urls = (select array[a, c] from urls) where name = 'New item';
reset role;
do $$ begin
  if (select updated_at from public.items where name = 'New item') is null then
    raise exception 'reordering photos did not stamp updated_at';
  end if;
end $$;
