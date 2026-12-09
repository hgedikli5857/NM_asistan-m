-- Binary ağaç: üstüne / araya ekleme ve aktiflik gün sayacı.

-- 1) Aktiflik: bitiş tarihi (kişi başı) ve yenileme süresi (ağacın tepesinde tutulur)
alter table public.binary_nodes add column if not exists active_until date;
alter table public.binary_nodes add column if not exists active_period smallint not null default 30;
alter table public.binary_nodes drop constraint if exists binary_nodes_active_period_chk;
alter table public.binary_nodes add constraint binary_nodes_active_period_chk check (active_period between 1 and 365);

-- 2) Kol tekilliği ertelenebilir kısıt olsun: araya eklemede bir anlık çakışma işlem sonunda denetlenir.
--    (parent_id, side) için NULL'lar farklı sayılır; tepe kişi (NULL, NULL) etkilenmez.
drop index if exists public.binary_nodes_slot_uq;
alter table public.binary_nodes drop constraint if exists binary_nodes_slot_uq;
alter table public.binary_nodes add constraint binary_nodes_slot_uq unique (parent_id, side) deferrable initially immediate;

-- 3) Üstüne / araya ekleme. RLS geçerli (security invoker): yalnızca kendi ağacında çalışır.
--   p_mode 'ust': yeni kişi p_ref'in yerini alır; p_ref, yeni kişinin p_keep_side koluna iner.
--   p_mode 'alt': yeni kişi p_ref'in p_side koluna girer; oradaki kişi (varsa) yeni kişinin p_keep_side koluna iner.
create or replace function public.binary_insert(p_mode text, p_ref uuid, p_side text, p_keep_side text, p_row jsonb)
returns public.binary_nodes language plpgsql security invoker set search_path = '' as $$
declare
  ref public.binary_nodes%rowtype;
  moved uuid;
  new_node public.binary_nodes%rowtype;
  par uuid; sd text;
begin
  if p_mode not in ('ust', 'alt') or coalesce(p_keep_side, '') not in ('L', 'R') then raise exception 'Geçersiz ekleme'; end if;
  select * into ref from public.binary_nodes where id = p_ref for update;
  if not found then raise exception 'Kişi bulunamadı'; end if;
  set constraints public.binary_nodes_slot_uq deferred;

  if p_mode = 'alt' then
    if coalesce(p_side, '') not in ('L', 'R') then raise exception 'Kol seç'; end if;
    par := ref.id; sd := p_side;
    select id into moved from public.binary_nodes where parent_id = ref.id and side = p_side;
  else
    moved := ref.id;
    if ref.parent_id is null then par := ref.id; sd := p_keep_side;  -- tepe: önce geçici olarak altına ekle
    else par := ref.parent_id; sd := ref.side; end if;
  end if;

  insert into public.binary_nodes (org_id, parent_id, side, full_name, one_more_id, career, status, entry_qv, left_qv, right_qv,
    left_cv, right_cv, phone, joined_on, active_until)
  values (ref.org_id, par, sd, p_row->>'full_name', nullif(p_row->>'one_more_id', ''), coalesce(nullif(p_row->>'career', ''), 'Guest'),
    coalesce(nullif(p_row->>'status', ''), 'aktif'), (p_row->>'entry_qv')::int, (p_row->>'left_qv')::int, (p_row->>'right_qv')::int,
    (p_row->>'left_cv')::int, (p_row->>'right_cv')::int, nullif(p_row->>'phone', ''), (nullif(p_row->>'joined_on', ''))::date,
    (nullif(p_row->>'active_until', ''))::date)
  returning * into new_node;

  if moved is not null then
    update public.binary_nodes set parent_id = new_node.id, side = p_keep_side where id = moved;
  end if;
  if p_mode = 'ust' and ref.parent_id is null then
    -- Yeni kişi tepeye çıkar; aktiflik süresi ayarı da tepeyle taşınır
    update public.binary_nodes set parent_id = null, side = null, active_period = ref.active_period where id = new_node.id
      returning * into new_node;
  end if;
  return new_node;
end $$;
revoke all on function public.binary_insert(text, uuid, text, text, jsonb) from public, anon;
grant execute on function public.binary_insert(text, uuid, text, text, jsonb) to authenticated;
