-- ==============================================================================
-- 009_remove_direct_profile_reads.sql
-- Final step of audit finding 1: signed-in users can no longer read other
-- users' profile rows (birthday, is_minor, parent_email, ...) from the table.
-- Other profiles then come only from get_public_profiles() / find_profile()
-- (added in 008).
--
-- RUN ONLY AFTER nobody uses app v1.0.14 or older. Those versions read other
-- profiles straight from the table, so after this they would show blank
-- friend names, list-member names and message senders, and friend search
-- would find nobody. Check PostHog for active v1.0.14 users first.
--
-- Changes no rows. Undo: recreate the policy below.
--   create policy "profiles_read_all" on public.profiles
--     for select to authenticated using (true);
-- ==============================================================================

drop policy if exists "profiles_read_all" on public.profiles;
-- Remaining: profiles_self (ALL, own row) plus own-row insert/update policies.
