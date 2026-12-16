-- After 020_rollback, the columns and the function are gone and items remain.
do $$ begin
  if exists (select 1 from information_schema.columns
             where table_name = 'items' and column_name in ('priority', 'tags')) then
    raise exception 'priority or tags still there';
  end if;
  if exists (select 1 from pg_proc where proname = 'item_tags_are_valid') then
    raise exception 'item_tags_are_valid still there';
  end if;
  if (select count(*) from public.items) <> 3 then
    raise exception 'items lost on rollback';
  end if;
end $$;
