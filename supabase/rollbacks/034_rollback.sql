-- Undoes 034_gmail_forwarding_link.sql: back to keeping Gmail's code only.

begin;

drop function if exists public.record_gmail_forwarding_code(text, text, text);

create or replace function public.record_gmail_forwarding_code(p_token text, p_code text)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
begin
  if p_code is null or p_code !~ '^[0-9]{6,12}$' then
    return false;
  end if;
  update public.order_forwarding
  set gmail_code = p_code, gmail_code_at = now(), last_email_at = now()
  where token = lower(p_token);
  return found;
end;
$$;

revoke all on function public.record_gmail_forwarding_code(text, text) from public, anon, authenticated;
grant execute on function public.record_gmail_forwarding_code(text, text) to service_role;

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
    'last_email_at', f.last_email_at,
    'orders_30_days', (
      select count(*) from public.tracked_orders o
      where o.user_id = f.user_id and o.created_at > now() - interval '30 days')
  ) end
  from (select auth.uid() as uid) me
  left join public.order_forwarding f on f.user_id = me.uid;
$$;

alter table public.order_forwarding drop constraint if exists order_forwarding_link_check;
alter table public.order_forwarding drop column if exists gmail_link;

commit;
