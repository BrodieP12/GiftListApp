-- After 017_rollback, each item keeps its cover in image_uri and image_urls is gone.
do $$ begin
  if exists (select 1 from information_schema.columns where table_name = 'items' and column_name = 'image_urls') then
    raise exception 'image_urls still there';
  end if;
  if (select image_uri from public.items where name = 'New item') not like '%/u1/a.jpg' then
    raise exception 'cover lost on rollback';
  end if;
end $$;
