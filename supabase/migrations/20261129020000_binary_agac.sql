-- Binary ağaç (sol/sağ kol): liderin kendi ekip haritası, QV/CV takibi ve kişi notları.
-- Her kayıt yalnızca onu oluşturan kişiye görünür (aday verisiyle aynı ilke).

create table if not exists public.binary_nodes (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations(id) on delete cascade,
  owner_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  member_user_id uuid references auth.users(id) on delete set null,
  parent_id uuid references public.binary_nodes(id) on delete restrict,
  side text check (side in ('L','R')),
  full_name text not null check (length(full_name) between 1 and 120),
  one_more_id text check (one_more_id is null or length(one_more_id) <= 30),
  career text not null default 'Guest' check (length(career) <= 40),
  status text not null default 'aktif' check (status in ('aktif','takipte','pasif')),
  entry_qv int check (entry_qv between 0 and 10000000),
  left_qv int check (left_qv between 0 and 10000000),
  right_qv int check (right_qv between 0 and 10000000),
  left_cv int check (left_cv between 0 and 10000000),
  right_cv int check (right_cv between 0 and 10000000),
  phone text check (phone is null or length(phone) <= 30),
  joined_on date,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint binary_nodes_root_side check ((parent_id is null) = (side is null)),
  constraint binary_nodes_not_self check (parent_id is null or parent_id <> id)
);
-- Bir kolda tek kişi, kişi başına tek kök, bir üye haritada bir kez
create unique index if not exists binary_nodes_slot_uq on public.binary_nodes (parent_id, side) where parent_id is not null;
create unique index if not exists binary_nodes_root_uq on public.binary_nodes (owner_id, org_id) where parent_id is null;
create unique index if not exists binary_nodes_member_uq on public.binary_nodes (owner_id, org_id, member_user_id) where member_user_id is not null;
create index if not exists binary_nodes_owner_idx on public.binary_nodes (owner_id, org_id);
create index if not exists binary_nodes_parent_idx on public.binary_nodes (parent_id);
create index if not exists binary_nodes_member_idx on public.binary_nodes (member_user_id);
drop trigger if exists binary_nodes_updated on public.binary_nodes;
create trigger binary_nodes_updated before update on public.binary_nodes for each row execute function public.set_updated_at();

alter table public.binary_nodes enable row level security;
drop policy if exists "binary: sahibi" on public.binary_nodes;
create policy "binary: sahibi" on public.binary_nodes for all to authenticated
  using (owner_id = (select auth.uid()) and private.is_org_member(org_id))
  with check (
    owner_id = (select auth.uid()) and private.is_org_member(org_id)
    and (parent_id is null or exists (
      select 1 from public.binary_nodes p
      where p.id = parent_id and p.owner_id = (select auth.uid()) and p.org_id = binary_nodes.org_id))
  );

create table if not exists public.binary_notes (
  id uuid primary key default gen_random_uuid(),
  node_id uuid not null references public.binary_nodes(id) on delete cascade,
  owner_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  body text not null check (length(body) between 1 and 2000),
  created_at timestamptz not null default now()
);
create index if not exists binary_notes_node_idx on public.binary_notes (node_id, created_at desc);
create index if not exists binary_notes_owner_idx on public.binary_notes (owner_id);

alter table public.binary_notes enable row level security;
drop policy if exists "binary not: sahibi" on public.binary_notes;
create policy "binary not: sahibi" on public.binary_notes for all to authenticated
  using (owner_id = (select auth.uid()))
  with check (owner_id = (select auth.uid()) and exists (
    select 1 from public.binary_nodes n where n.id = node_id and n.owner_id = (select auth.uid())));
