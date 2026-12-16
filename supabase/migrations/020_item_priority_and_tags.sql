-- 020_item_priority_and_tags.sql
--
-- Item priority and tags (planned features #1 and #8).
--
-- 1. items.priority: how much the owner wants the item: 'high' (Must Have),
--    'medium' (Would Love) or 'low' (Nice to Have). Null means the owner
--    hasn't said, which is every item from before this migration; the app
--    shows no label for those rather than guessing one.
-- 2. items.tags: short labels such as "Books" or "Tech", for filtering a
--    list. At most 10 per item, each 1-30 characters with no spaces at either
--    end, and no repeats (ignoring case). The app offers a preset list and
--    lets the owner type their own.
--
-- Both are shown to everyone who can see the item (the owner sets them for
-- the people buying), so the existing RLS on items covers them: members can
-- read, only the list's owner can write.
--
-- Changing either does NOT stamp items.updated_at (stamp_item_updated_at,
-- 013/017 is unchanged): that stamp tells people who claimed the item that
-- what they're buying changed, and a new priority or tag doesn't change that.
--
-- Safe for every shipped app: older apps never read or write the columns,
-- and new rows get the defaults (no priority, no tags).
--
-- Undo: supabase/rollbacks/020_rollback.sql

begin;

alter table public.items add column if not exists priority text;

alter table public.items drop constraint if exists items_priority_valid;
alter table public.items add constraint items_priority_valid
  check (priority is null or priority in ('high', 'medium', 'low'));

comment on column public.items.priority is
  'How much the owner wants the item: high (Must Have), medium (Would Love), low (Nice to Have), or null if not set.';

alter table public.items add column if not exists tags text[] not null default '{}';

-- Whether `tags` is a valid set of item tags (see the file comment).
-- Immutable so a check constraint can use it.
create or replace function public.item_tags_are_valid(tags text[])
returns boolean
language sql
immutable
set search_path = ''
as $$
  select tags is not null
    and cardinality(tags) <= 10
    and array_position(tags, null) is null
    and not exists (
      select 1 from unnest(tags) as t
      where t <> btrim(t) or char_length(t) not between 1 and 30
    )
    and (select count(distinct lower(t)) from unnest(tags) as t) = cardinality(tags);
$$;
-- Check constraints run it as whoever writes the row, so the app's roles
-- need it. It only inspects the array it's given.
revoke all on function public.item_tags_are_valid(text[]) from public;
grant execute on function public.item_tags_are_valid(text[]) to anon, authenticated, service_role;

alter table public.items drop constraint if exists items_tags_valid;
alter table public.items add constraint items_tags_valid
  check (public.item_tags_are_valid(tags));

comment on column public.items.tags is
  'Short labels for filtering (at most 10, each 1-30 characters, no repeats ignoring case).';

commit;
