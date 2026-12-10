-- 010_protect_profile_flags_and_feedback.sql
--
-- Closes two holes left after 008. Safe for every shipped app version
-- (v1.0.12, v1.0.14): nothing they send is rejected; values users must not
-- control are quietly kept or filled in by the database instead.
-- Undo: supabase/rollbacks/010_rollback.sql
--
-- 1. profiles: the "profiles_self" rule lets a user write every column of
--    their own row. Users (the anon / authenticated roles) can no longer:
--    - make themselves premium (is_premium is always false on sign-up and
--      keeps its stored value on every edit),
--    - switch off child protection (once is_minor is true it stays true, and
--      a parent email that has been set can't be replaced),
--    - put someone else's email on their profile (email always follows the
--      email of the signed-in account).
--    Admin code (service_role, dashboard, security definer functions) is not
--    limited, so premium purchases and support fixes still work there.
--
-- 2. feedback: anyone could insert feedback with any user_id / user_email.
--    Signed-out feedback still works (the shake-to-report button is on the
--    sign-in screen too), but the sender can only be yourself or nobody,
--    user_email is filled in from the signed-in account, and text is capped.

begin;

-- 1. profiles --------------------------------------------------------------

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

drop trigger if exists protect_profile_flags on public.profiles;
create trigger protect_profile_flags
  before insert or update on public.profiles
  for each row execute function public.protect_profile_flags();

-- 2. feedback --------------------------------------------------------------

drop policy if exists "Anyone can insert feedback" on public.feedback;
drop policy if exists "feedback_insert" on public.feedback;
drop policy if exists "feedback_insert_own_or_anonymous" on public.feedback;
create policy "feedback_insert_own_or_anonymous" on public.feedback
  for insert to anon, authenticated
  with check (
    -- ::text on both sides: live stores user_id as text, the repo schema as uuid
    (user_id is null or user_id::text = auth.uid()::text)
    and char_length(coalesce(text, '')) <= 5000
  );

create or replace function public.stamp_feedback_sender()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if current_user in ('anon', 'authenticated') then
    new.user_email := case
      when new.user_id is null then null
      else nullif(auth.jwt() ->> 'email', '')
    end;
  end if;
  return new;
end $$;

drop trigger if exists stamp_feedback_sender on public.feedback;
create trigger stamp_feedback_sender
  before insert on public.feedback
  for each row execute function public.stamp_feedback_sender();

commit;
