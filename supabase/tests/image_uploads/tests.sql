-- Tests for 015_image_upload_moderation_log. Each block raises on failure.
insert into auth.users values ('00000000-0000-0000-0000-000000000001');

-- The private review bucket exists.
do $$ begin
  if not exists (select 1 from storage.buckets where id = 'moderation-flagged' and public = false) then
    raise exception 'moderation-flagged bucket missing or public';
  end if;
end $$;

-- service_role can log attempts; defaults fill in.
set role service_role;
insert into public.image_uploads (user_id, image_sha256, size_bytes, content_type, source_page,
  sightengine_response, moderation_result, passed_moderation)
values ('00000000-0000-0000-0000-000000000001', 'abc', 1234, 'image/jpeg', 'AddItem',
  '{"status":"success","nudity":{"erotica":0.9}}', 'Flagged: erotica (0.90)', false);
do $$ begin
  if (select upload_succeeded from public.image_uploads) is distinct from false
     or (select attempted_at from public.image_uploads) is null then
    raise exception 'defaults not applied';
  end if;
end $$;
reset role;

-- Clients can neither read nor write it.
do $$
declare r text;
begin
  foreach r in array array['anon', 'authenticated'] loop
    execute format('set local role %I', r);
    begin
      perform count(*) from public.image_uploads;
      raise exception '% could read image_uploads', r;
    exception when insufficient_privilege then null;
    end;
    begin
      insert into public.image_uploads (user_id, size_bytes, moderation_result)
      values ('00000000-0000-0000-0000-000000000001', 1, 'Passed');
      raise exception '% could write image_uploads', r;
    exception when insufficient_privilege then null;
    end;
    reset role;
  end loop;
end $$;

-- A user's rows go with their account.
delete from auth.users;
do $$ begin
  if exists (select 1 from public.image_uploads) then
    raise exception 'rows not removed with the user';
  end if;
end $$;
