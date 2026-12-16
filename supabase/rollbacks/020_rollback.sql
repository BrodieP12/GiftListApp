-- Undoes 020_item_priority_and_tags.sql: items lose their priority and tags.
-- Roll back the app first: versions that read or write priority or tags fail
-- to save items without them.

begin;

alter table public.items drop constraint if exists items_tags_valid;
alter table public.items drop constraint if exists items_priority_valid;
alter table public.items drop column if exists tags;
alter table public.items drop column if exists priority;
drop function if exists public.item_tags_are_valid(text[]);

commit;
