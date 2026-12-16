-- Tests for 020_item_priority_and_tags. Each block raises on failure.

-- Existing items have no priority and no tags.
do $$ begin
  if (select priority from public.items where name = 'Old item') is not null
     or (select tags from public.items where name = 'Old item') <> '{}' then
    raise exception 'existing item did not get the defaults';
  end if;
end $$;

-- The app can save a priority and tags (including tags it made up).
set role authenticated;
insert into public.items (name, priority, tags) values ('New item', 'high', array['Books', 'Signed copy']);
update public.items set priority = 'low', tags = array['Tech'] where name = 'Old item';
update public.items set priority = null where name = 'Old item';
reset role;
do $$ begin
  if (select priority from public.items where name = 'New item') <> 'high'
     or (select tags from public.items where name = 'New item') <> array['Books', 'Signed copy'] then
    raise exception 'priority or tags not saved';
  end if;
end $$;

-- An older app that sends neither still saves items.
set role authenticated;
insert into public.items (name) values ('Older app item');
reset role;

-- Changing priority or tags doesn't mark the item as changed for claimers.
do $$ begin
  if (select updated_at from public.items where name = 'Old item') <> '2026-01-01T00:00:00Z' then
    raise exception 'priority/tags change stamped updated_at';
  end if;
end $$;
-- ...but changing what it is still does.
update public.items set name = 'Old item renamed' where name = 'Old item';
do $$ begin
  if (select updated_at from public.items where name = 'Old item renamed') = '2026-01-01T00:00:00Z' then
    raise exception 'rename no longer stamps updated_at';
  end if;
end $$;
update public.items set name = 'Old item' where name = 'Old item renamed';

-- Bad values are refused, for the app and for everyone else.
do $$
declare
  bad_priority text;
  bad_tags text[];
begin
  foreach bad_priority in array array['urgent', 'HIGH', ''] loop
    begin
      update public.items set priority = bad_priority where name = 'New item';
      raise exception 'priority % was accepted', bad_priority;
    exception when check_violation then null;
    end;
  end loop;

  for bad_tags in
    select v from (values
      (array['']),                                  -- empty
      (array['   ']),                               -- only spaces
      (array[' Books']),                            -- leading space
      (array['Books ']),                            -- trailing space
      (array[repeat('x', 31)]),                     -- too long
      (array['Books', 'books']),                    -- repeat, ignoring case
      (array['Books', null]),                       -- null entry
      (array['1','2','3','4','5','6','7','8','9','10','11']) -- more than 10
    ) as t(v)
  loop
    begin
      update public.items set tags = bad_tags where name = 'New item';
      raise exception 'tags % were accepted', bad_tags;
    exception when check_violation then null;
    end;
  end loop;

  begin
    update public.items set tags = null where name = 'New item';
    raise exception 'null tags were accepted';
  exception when not_null_violation or check_violation then null;
  end;
end $$;

-- The limits themselves are allowed: 10 tags of 30 characters.
update public.items
set tags = array(select repeat(chr(64 + i), 30) from generate_series(1, 10) as i)
where name = 'New item';
