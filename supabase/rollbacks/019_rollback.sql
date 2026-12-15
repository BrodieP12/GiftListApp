-- Undoes 019_analytics_opt_out.sql: removes the "Share usage data" setting.
-- Apps that write it then fail to save the Privacy switch, and people who
-- turned it off would be tracked again, so roll the app back first.

begin;

alter table public.profiles drop column if exists analytics_opt_out;

commit;
