-- binary_nodes politikası kendi tablosunu sorguladığı için "infinite recursion" veriyordu.
-- Üst düğüm kontrolü RLS'yi atlayan (security definer) bir yardımcıya taşındı.
create or replace function private.binary_parent_ok(p_parent uuid, p_org uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select p_parent is null or exists (
    select 1 from public.binary_nodes p
    where p.id = p_parent and p.owner_id = (select auth.uid()) and p.org_id = p_org);
$$;
revoke execute on function private.binary_parent_ok(uuid, uuid) from public, anon;
grant execute on function private.binary_parent_ok(uuid, uuid) to authenticated;

drop policy if exists "binary: sahibi" on public.binary_nodes;
create policy "binary: sahibi" on public.binary_nodes for all to authenticated
  using (owner_id = (select auth.uid()) and private.is_org_member(org_id))
  with check (owner_id = (select auth.uid()) and private.is_org_member(org_id)
              and private.binary_parent_ok(parent_id, org_id));
