-- Tests for 016_profile_photos. Each block raises on failure.
insert into auth.users values ('00000000-0000-0000-0000-000000000001'), ('00000000-0000-0000-0000-000000000002');

-- The public profile-photos bucket exists.
do $$ begin
  if not exists (select 1 from storage.buckets where id = 'profile-photos' and public) then
    raise exception 'profile-photos bucket missing or not public';
  end if;
end $$;

-- The app can't set photo_url when creating a profile...
set role authenticated;
insert into public.profiles (id, email, photo_url)
values ('00000000-0000-0000-0000-000000000001', 'a@example.com', 'https://evil.example/x.jpg');
reset role;
do $$ begin
  if (select photo_url from public.profiles where id = '00000000-0000-0000-0000-000000000001') is not null then
    raise exception 'app set photo_url on insert';
  end if;
end $$;

-- ...the server can...
set role service_role;
update public.profiles set photo_url = 'https://sb/profile-photos/1/a.jpg'
where id = '00000000-0000-0000-0000-000000000001';
reset role;

-- ...and the app can neither change nor clear it, while its other edits still save.
set role authenticated;
update public.profiles set photo_url = 'https://evil.example/y.jpg', display_name = 'alice'
where id = '00000000-0000-0000-0000-000000000001';
update public.profiles set photo_url = null where id = '00000000-0000-0000-0000-000000000001';
reset role;
do $$ begin
  if (select photo_url from public.profiles where id = '00000000-0000-0000-0000-000000000001')
     is distinct from 'https://sb/profile-photos/1/a.jpg' then
    raise exception 'app changed photo_url';
  end if;
  if (select display_name from public.profiles where id = '00000000-0000-0000-0000-000000000001') <> 'alice' then
    raise exception 'other profile edits were lost';
  end if;
end $$;

-- 010's protections still hold.
set role authenticated;
update public.profiles set is_premium = true where id = '00000000-0000-0000-0000-000000000001';
reset role;
do $$ begin
  if (select is_premium from public.profiles where id = '00000000-0000-0000-0000-000000000001') then
    raise exception 'app made itself premium';
  end if;
end $$;
