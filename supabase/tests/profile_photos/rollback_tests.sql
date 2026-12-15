-- After 016_rollback, the app can write photo_url again (010 behaviour).
set role authenticated;
update public.profiles set photo_url = 'https://example.com/z.jpg'
where id = '00000000-0000-0000-0000-000000000001';
reset role;
do $$ begin
  if (select photo_url from public.profiles where id = '00000000-0000-0000-0000-000000000001')
     is distinct from 'https://example.com/z.jpg' then
    raise exception 'rollback did not restore 010 behaviour';
  end if;
end $$;
