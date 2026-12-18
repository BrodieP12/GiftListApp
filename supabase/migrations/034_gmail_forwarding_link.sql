-- 034_gmail_forwarding_link.sql
--
-- Gmail's "confirm forwarding" email can come with only a confirmation link
-- and no code (seen 2026-12-18: the subject had no "(#123456789)"), so the
-- app never showed anything and the address couldn't be confirmed. This keeps
-- the link too, for the app to show as a button, alongside the code.
--
-- - order_forwarding.gmail_link: the link, only ever a Gmail settings URL.
-- - record_gmail_forwarding_code(token, code, link): either may be null;
--   false when neither is usable.
-- - order_tracking_status() also returns gmail_link (for 3 days, as the code).
--
-- Undo: supabase/rollbacks/034_rollback.sql

begin;

alter table public.order_forwarding
  add column if not exists gmail_link text;

alter table public.order_forwarding
  drop constraint if exists order_forwarding_link_check;
alter table public.order_forwarding
  add constraint order_forwarding_link_check check (
    gmail_link is null
    or (gmail_link ~ '^https://mail(-settings)?\.google\.com/mail/[^[:space:]]+$' and length(gmail_link) <= 2000)
  );

drop function if exists public.record_gmail_forwarding_code(text, text);

create or replace function public.record_gmail_forwarding_code(p_token text, p_code text, p_link text default null)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_code text := case when p_code ~ '^[0-9]{6,12}$' then p_code end;
  v_link text := case
    when p_link ~ '^https://mail(-settings)?\.google\.com/mail/[^[:space:]]+$' and length(p_link) <= 2000 then p_link
  end;
begin
  if v_code is null and v_link is null then
    return false;
  end if;
  update public.order_forwarding
  set gmail_code = v_code, gmail_link = v_link, gmail_code_at = now(), last_email_at = now()
  where token = lower(p_token);
  return found;
end;
$$;

revoke all on function public.record_gmail_forwarding_code(text, text, text) from public, anon, authenticated;
grant execute on function public.record_gmail_forwarding_code(text, text, text) to service_role;

-- Null when off; else the token, Gmail's confirmation code and link (for 3
-- days) and how many orders were found in the last 30 days.
create or replace function public.order_tracking_status()
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select case when f.user_id is null then null else jsonb_build_object(
    'token', f.token,
    'gmail_code', case when f.gmail_code_at > now() - interval '3 days' then f.gmail_code end,
    'gmail_link', case when f.gmail_code_at > now() - interval '3 days' then f.gmail_link end,
    'last_email_at', f.last_email_at,
    'orders_30_days', (
      select count(*) from public.tracked_orders o
      where o.user_id = f.user_id and o.created_at > now() - interval '30 days')
  ) end
  from (select auth.uid() as uid) me
  left join public.order_forwarding f on f.user_id = me.uid;
$$;

commit;
