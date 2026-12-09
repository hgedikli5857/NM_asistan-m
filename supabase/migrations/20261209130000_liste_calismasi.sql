-- Liste çalışması: üye isterse sıcak listesini sponsoruyla (ve ekip liderleriyle) paylaşır.
-- Paylaşılan yalnızca isim, sıcaklık, aşama, kategori ve "İlk 20" işaretidir; telefon ve notlar asla gitmez.
create table if not exists public.list_shares (
  user_id uuid not null references auth.users(id) on delete cascade,
  org_id uuid not null references public.organizations(id) on delete cascade,
  enabled boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (user_id, org_id)
);
alter table public.list_shares enable row level security;
drop policy if exists list_shares_own on public.list_shares;
create policy list_shares_own on public.list_shares for all to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()) and private.is_org_member(org_id));

-- Paylaşımı görebilen: o ekipte üyenin sponsoru ya da ekibin sahibi/lideri
create or replace function private.can_view_list(p_user uuid, p_org uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.list_shares s where s.user_id = p_user and s.org_id = p_org and s.enabled)
    and p_user <> (select auth.uid())
    and (exists (select 1 from public.memberships m where m.org_id = p_org and m.user_id = p_user and m.sponsor_user_id = (select auth.uid()))
         or private.has_org_role(p_org, array['owner','leader']::public.org_role[]))
$$;

-- Bana açılmış listeler (Ekip ekranındaki üye kartları için)
create or replace function public.shared_lists(p_org uuid)
returns table (user_id uuid, people int, first20 int)
language sql stable security definer set search_path = '' as $$
  select s.user_id,
    (select count(*)::int from public.prospects p where p.owner_id = s.user_id and p.deleted_at is null),
    (select count(*)::int from public.prospects p where p.owner_id = s.user_id and p.deleted_at is null and 'ilk20' = any(p.tags))
  from public.list_shares s
  where s.org_id = p_org and s.enabled and private.can_view_list(s.user_id, p_org)
$$;

-- Bir üyenin paylaştığı liste: telefon/not yok
create or replace function public.shared_list(p_user uuid, p_org uuid)
returns table (full_name text, temperature text, stage text, category text, first20 boolean, created_at timestamptz)
language sql stable security definer set search_path = '' as $$
  select p.full_name, p.temperature::text, p.stage::text, p.extra->>'liste', 'ilk20' = any(p.tags), p.created_at
  from public.prospects p
  where p.owner_id = p_user and p.deleted_at is null and private.can_view_list(p_user, p_org)
  order by ('ilk20' = any(p.tags)) desc, p.created_at
  limit 500
$$;

revoke all on function private.can_view_list(uuid, uuid) from public, anon;
revoke all on function public.shared_lists(uuid) from public, anon;
revoke all on function public.shared_list(uuid, uuid) from public, anon;
grant execute on function public.shared_lists(uuid) to authenticated;
grant execute on function public.shared_list(uuid, uuid) to authenticated;
