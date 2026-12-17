-- What 029 needs beyond the other stubs: list share codes (exchange codes
-- never match one).
alter table public.lists add column share_code text;
