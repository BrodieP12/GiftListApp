-- Tests for 018_list_cover_photos. Each block raises on failure.
\set good 'https://proj.supabase.co/storage/v1/object/public/item-images/u1/cover.jpg'

-- The owner's app can set a stored photo, change the title alongside, and clear it.
set role authenticated;
update public.lists set cover_photo_url = :'good', title = 'Birthday 2027';
reset role;
do $$ begin
  if (select cover_photo_url from public.lists) not like '%/u1/cover.jpg' then
    raise exception 'stored cover not saved';
  end if;
end $$;
set role authenticated;
update public.lists set cover_photo_url = null;
reset role;
do $$ begin
  if (select cover_photo_url from public.lists) is not null then
    raise exception 'cover not cleared';
  end if;
end $$;

-- Photos from anywhere else are refused for the app, on update and insert...
do $$
declare bad text;
begin
  foreach bad in array array[
    'https://evil.example/x.jpg',
    'https://proj.supabase.co/storage/v1/object/public/item-images/u1/missing.jpg'
  ] loop
    set local role authenticated;
    begin
      update public.lists set cover_photo_url = bad;
      raise exception 'accepted %', bad;
    exception when sqlstate '22023' then null;
    end;
    begin
      insert into public.lists (title, cover_photo_url) values ('New', bad);
      raise exception 'insert accepted %', bad;
    exception when sqlstate '22023' then null;
    end;
    reset role;
  end loop;
end $$;

-- ...but admin code isn't limited, and other edits to such a list still save.
set role service_role;
update public.lists set cover_photo_url = 'https://elsewhere.example/x.jpg';
reset role;
set role authenticated;
update public.lists set title = 'Renamed';
reset role;
