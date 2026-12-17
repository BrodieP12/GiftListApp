-- What 027 needs beyond the other stubs: when each claim was made.
alter table public.claims add column claimed_at timestamptz default now();
-- The live database lets signed-in users read lists (row-level security
-- narrows it); the policies on gift_thanks look at lists.
grant select on public.lists to authenticated;
