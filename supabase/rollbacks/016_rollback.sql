-- Undoes 016_profile_photos.sql: the app can write profiles.photo_url again
-- (protect_profile_flags as in 010). The profile-photos bucket is left in
-- place because Storage won't let SQL delete a bucket that holds files:
-- empty and delete it from the dashboard if it should go too. Roll back the
-- app and the profile-photo Edge Function first.

begin;

create or replace function public.protect_profile_flags()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  account_email text := nullif(auth.jwt() ->> 'email', '');
begin
  if current_user not in ('anon', 'authenticated') then
    return new;
  end if;

  if tg_op = 'INSERT' then
    new.is_premium := false;
    new.email := coalesce(account_email, new.email);
    return new;
  end if;

  new.is_premium := old.is_premium;
  new.email := coalesce(account_email, old.email);
  if old.is_minor then
    new.is_minor := true;
    new.parent_email := coalesce(nullif(old.parent_email, ''), new.parent_email);
  end if;
  return new;
end $$;

commit;
