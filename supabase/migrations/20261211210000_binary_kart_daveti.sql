-- Binary ağaçtaki karttan davet: kişi linkle katılınca kendi kartına otomatik bağlanır
alter table public.invitations add column if not exists binary_node_id uuid references public.binary_nodes(id) on delete set null;
create index if not exists invitations_binary_node_idx on public.invitations(binary_node_id) where binary_node_id is not null;

create or replace function public.accept_invitation(p_code text)
returns uuid language plpgsql security definer set search_path to '' as $function$
declare v public.invitations%rowtype; uid uuid := (select auth.uid());
begin
  if uid is null then raise exception 'Giriş yapmalısın'; end if;
  select * into v from public.invitations where code = p_code for update;
  if not found then raise exception 'Davet bulunamadı'; end if;
  if not exists (select 1 from public.memberships where org_id = v.org_id and user_id = uid) then
    if v.revoked or v.expires_at <= now() or v.uses >= v.max_uses then raise exception 'Davetin süresi dolmuş ya da kullanılmış'; end if;
    insert into public.memberships(org_id, user_id, role, sponsor_user_id) values (v.org_id, uid, v.role, v.sponsor_user_id);
    update public.invitations set uses = uses + 1 where id = v.id;
  end if;
  -- Karttan gönderilen davet: kartı (boşsa) bu kullanıcıya bağla
  if v.binary_node_id is not null then
    update public.binary_nodes n set member_user_id = uid
     where n.id = v.binary_node_id and n.org_id = v.org_id and n.owner_id = v.created_by and n.member_user_id is null
       and not exists (select 1 from public.binary_nodes x where x.owner_id = n.owner_id and x.org_id = n.org_id and x.member_user_id = uid);
  end if;
  return v.org_id;
end; $function$;
