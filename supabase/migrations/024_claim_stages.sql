-- 024_claim_stages.sql
--
-- Claim stages: a claim moves from Reserved to Bought to Delivered, instead
-- of only "claimed". Shown in the app while the claim-stages flag is on.
--
-- - claims.stage: 'reserved' (the default, so every existing claim and every
--   claim made by an older app is Reserved), 'bought' or 'delivered', with
--   the time each was reached. Like the rest of a claim, the list owner can
--   never see it (migration 008's rules).
-- - claims.auto_release: only claims made by an app that shows stages are
--   released automatically. Older apps can't mark a gift bought, so their
--   claims (and every claim made before this migration) never are.
-- - set_claim_stage(): the only way to change a stage, and only by the person
--   who claimed the item. Moving it to Delivered sends the list owner one
--   "A gift for you has arrived" push that says neither what nor from whom.
-- - process_claim_reservations(): run hourly by pg_cron. A reservation still
--   not bought after 10 days gets one reminder; 4 days after the reminder
--   it's released, which tells the other givers it's free again (011's
--   push_on_claim). Nothing is released without that reminder first.
--
-- Safe for every shipped app: older builds only insert and delete claims,
-- and those keep working as before.
--
-- Undo: supabase/rollbacks/024_rollback.sql

begin;

alter table public.claims
  add column if not exists stage text not null default 'reserved',
  add column if not exists bought_at timestamptz,
  add column if not exists delivered_at timestamptz,
  add column if not exists reminded_at timestamptz,
  add column if not exists owner_notified_at timestamptz,
  -- Added as false so existing claims are never released; new claims from
  -- the app set it themselves.
  add column if not exists auto_release boolean not null default false;

alter table public.claims drop constraint if exists claims_stage_check;
alter table public.claims add constraint claims_stage_check
  check (stage in ('reserved', 'bought', 'delivered'));

-- Only the reservations the hourly job looks at.
create index if not exists claims_pending_reservations_idx
  on public.claims (claimed_at)
  where stage = 'reserved' and auto_release;

-- Changing a stage --------------------------------------------------------------

create or replace function public.set_claim_stage(p_item_id uuid, p_stage text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_claim public.claims;
  v_list record;
begin
  if auth.uid() is null then
    raise exception 'not signed in' using errcode = '42501';
  end if;
  if p_stage is null or p_stage not in ('reserved', 'bought', 'delivered') then
    raise exception 'unknown stage %', p_stage using errcode = '22023';
  end if;

  select * into v_claim
  from public.claims c
  where c.item_id = p_item_id and c.claimed_by = auth.uid()
  for update;

  if not found then
    raise exception 'not your claim' using errcode = '42501';
  end if;

  update public.claims c
  set stage = p_stage,
      bought_at = case when p_stage in ('bought', 'delivered') then coalesce(c.bought_at, now()) end,
      delivered_at = case when p_stage = 'delivered' then coalesce(c.delivered_at, now()) end,
      -- Someone who steps back to Reserved is clearly still on it.
      auto_release = case when p_stage = 'reserved' and c.stage <> 'reserved' then false else c.auto_release end
  where c.item_id = p_item_id;

  -- Tell the owner once, however often the stage goes back and forth.
  if p_stage = 'delivered' and v_claim.owner_notified_at is null then
    select l.id, l.title, l.owner_id
    into v_list
    from public.items i
    join public.lists l on l.id = i.list_id
    where i.id = p_item_id;

    if found and v_list.owner_id is distinct from auth.uid() then
      update public.claims set owner_notified_at = now() where item_id = p_item_id;
      begin
        perform public.send_push(
          array[v_list.owner_id],
          'gift_delivered',
          'A gift for you has arrived',
          public.push_clip('Something from "' || coalesce(v_list.title, 'your list') || '" has been delivered. No peeking!'),
          jsonb_build_object(
            'eventType', 'gift_delivered',
            'listId', v_list.id,
            'ownerId', v_list.owner_id
          )
        );
      exception when others then
        raise warning 'set_claim_stage: push failed: %', sqlerrm;
      end;
    end if;
  end if;
end;
$$;

revoke all on function public.set_claim_stage(uuid, text) from public, anon;
grant execute on function public.set_claim_stage(uuid, text) to authenticated;

-- Reminding and releasing ---------------------------------------------------------

create or replace function public.process_claim_reservations(
  p_remind_after interval default interval '10 days',
  p_release_after_reminder interval default interval '4 days'
)
returns table (reminded int, released int)
language plpgsql
security definer
set search_path = ''
as $$
declare
  r record;
  v_reminded int := 0;
  v_released int := 0;
begin
  -- One reminder per reservation.
  for r in
    select c.item_id, c.claimed_by, i.name as item_name, l.id as list_id, l.title, l.owner_id
    from public.claims c
    join public.items i on i.id = c.item_id
    join public.lists l on l.id = i.list_id
    where c.stage = 'reserved'
      and c.auto_release
      and c.reminded_at is null
      and c.claimed_at <= now() - p_remind_after
    for update of c skip locked
  loop
    update public.claims set reminded_at = now() where item_id = r.item_id;
    v_reminded := v_reminded + 1;
    begin
      perform public.send_push(
        array[r.claimed_by],
        'claim_reminder',
        'Still getting this?',
        public.push_clip('You reserved "' || coalesce(r.item_name, 'a gift') || '" on '
          || coalesce(r.title, 'a list') || '. Mark it bought, or it will be released in 4 days.'),
        jsonb_build_object(
          'eventType', 'claim_reminder',
          'listId', r.list_id,
          'ownerId', r.owner_id,
          'itemId', r.item_id
        )
      );
    exception when others then
      raise warning 'process_claim_reservations: reminder push failed: %', sqlerrm;
    end;
  end loop;

  -- Released only after the reminder had time to land.
  with gone as (
    delete from public.claims c
    where c.stage = 'reserved'
      and c.auto_release
      and c.reminded_at is not null
      and c.reminded_at <= now() - p_release_after_reminder
    returning 1
  )
  select count(*) into v_released from gone;

  return query select v_reminded, v_released;
end;
$$;

revoke all on function public.process_claim_reservations(interval, interval) from public, anon, authenticated;

-- Hourly, where pg_cron is on (it is on the live project; local test
-- databases skip this). Scheduling by name replaces an earlier schedule.
do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.schedule(
      'claim-reservations',
      '23 * * * *',
      'select * from public.process_claim_reservations()'
    );
  end if;
end;
$$;

commit;
