-- 010_rollback.sql — puts profiles and feedback back exactly as before 010.
-- No data is changed either way.

begin;

drop trigger if exists protect_profile_flags on public.profiles;
drop function if exists public.protect_profile_flags();

drop trigger if exists stamp_feedback_sender on public.feedback;
drop function if exists public.stamp_feedback_sender();

drop policy if exists "feedback_insert_own_or_anonymous" on public.feedback;
drop policy if exists "Anyone can insert feedback" on public.feedback;
drop policy if exists "feedback_insert" on public.feedback;
create policy "Anyone can insert feedback" on public.feedback
  for insert to public with check (true);
create policy "feedback_insert" on public.feedback
  for insert to public with check ((auth.uid() is not null));

commit;
