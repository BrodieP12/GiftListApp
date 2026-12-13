-- Stand-ins for the live schema 013 changes, as it was on 2026-12-13. See run.sh.
do $$ begin
  if not exists (select 1 from pg_roles where rolname = 'anon') then
    create role anon; create role authenticated; create role service_role;
  end if;
end $$;
create schema extensions;
create extension pgcrypto schema extensions;
create schema auth;
create table auth.users (id uuid primary key);
create function auth.uid() returns uuid language sql stable
  as $$ select nullif(current_setting('test.uid', true), '')::uuid $$;
grant usage on schema auth, extensions to anon, authenticated;
grant usage on schema public to anon, authenticated;

create table public.profiles (id uuid primary key references auth.users on delete cascade,
  display_name text, given_name text, family_name text, photo_url text, email text);
create table public.lists (id uuid primary key default gen_random_uuid(),
  owner_id uuid references public.profiles on delete cascade, title text not null,
  is_private boolean default true, share_code text unique, is_archived boolean default false);
create table public.list_members (list_id uuid references public.lists on delete cascade,
  user_id uuid references public.profiles on delete cascade,
  role text check (role in ('owner', 'member')), primary key (list_id, user_id));
create table public.items (id uuid primary key default gen_random_uuid(),
  list_id uuid references public.lists on delete cascade,
  owner_id uuid constraint items_owner_id_fkey references public.profiles,
  name text not null, description text not null default '', url text, image_uri text,
  price numeric, substitutions boolean not null default false,
  created_at timestamptz not null default now(), updated_at timestamptz);
create table public.claims (item_id uuid primary key references public.items on delete cascade,
  list_id uuid references public.lists on delete cascade,
  claimed_by uuid constraint claims_claimed_by_fkey references public.profiles,
  list_owner_id uuid constraint claims_list_owner_id_fkey references public.profiles,
  claimed_at timestamptz default now());
create table public.friends (id uuid primary key default gen_random_uuid(),
  requester_id uuid references public.profiles on delete cascade,
  addressee_id uuid references public.profiles on delete cascade, status text);
create table public.conversations (id uuid primary key default gen_random_uuid());
create table public.conversation_participants (
  conversation_id uuid references public.conversations on delete cascade,
  user_id uuid references public.profiles on delete cascade, primary key (conversation_id, user_id));
create table public.messages (id uuid primary key default gen_random_uuid(),
  conversation_id uuid references public.conversations on delete cascade,
  sender_id uuid references public.profiles on delete cascade, content text not null);

create table public.feedback (id uuid primary key default gen_random_uuid(),
  user_id text not null, user_email text not null, text text not null);

create function public.is_list_owner(p_list_id uuid) returns boolean
  language sql security definer set search_path to 'public'
  as $$ select exists (select 1 from public.lists where id = p_list_id and owner_id = auth.uid()) $$;
create function public.is_list_member(p_list_id uuid) returns boolean
  language sql security definer set search_path to 'public'
  as $$ select exists (select 1 from public.list_members where list_id = p_list_id and user_id = auth.uid()) $$;
create function public.is_conversation_participant(conv_id uuid) returns boolean
  language sql security definer set search_path to 'public'
  as $$ select exists (select 1 from public.conversation_participants
                       where conversation_id = conv_id and user_id = auth.uid()) $$;
create function public.add_owner_as_member() returns trigger
  language plpgsql security definer set search_path to 'public'
  as $$ begin insert into public.list_members (list_id, user_id, role) values (new.id, new.owner_id, 'owner')
        on conflict (list_id, user_id) do nothing; return new; end $$;
create trigger on_list_created after insert on public.lists
  for each row execute function public.add_owner_as_member();
create function public.handle_new_user() returns trigger
  language plpgsql security definer set search_path to 'public'
  as $$ begin insert into public.profiles (id) values (new.id) on conflict do nothing; return new; end $$;

alter table public.lists enable row level security;
alter table public.list_members enable row level security;
alter table public.items enable row level security;
alter table public.claims enable row level security;
alter table public.messages enable row level security;
alter table public.conversation_participants enable row level security;
alter table public.friends enable row level security;
alter table public.profiles enable row level security;
grant select, insert, update, delete on all tables in schema public to authenticated;

-- Policies as live before 013.
create policy "Owner can do everything with their list" on public.lists for all using (auth.uid() = owner_id);
create policy "Members can view lists they joined" on public.lists for select using (public.is_list_member(id));
create policy "Members can view membership rows" on public.list_members for select
  using ((auth.uid() = user_id) or public.is_list_owner(list_id));
create policy "Owner can manage members" on public.list_members for all using (public.is_list_owner(list_id));
create policy "List owner can manage items" on public.items for all using (public.is_list_owner(list_id));
create policy "List members can view items" on public.items for select using (public.is_list_member(list_id));
create policy "Members can claim" on public.claims for insert to authenticated with check (claimed_by = auth.uid());
create policy "Claims visible" on public.claims for select using (true);
create policy "Participants can send messages" on public.messages for insert
  with check ((auth.uid() = sender_id) and public.is_conversation_participant(conversation_id));
create policy "Participants can view messages" on public.messages for select
  using (public.is_conversation_participant(conversation_id));
create policy "Participants can view participant rows" on public.conversation_participants for select
  using (auth.uid() = user_id);
create policy "profiles_self" on public.profiles for all using (id = auth.uid());
