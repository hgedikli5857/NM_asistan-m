-- Binary ağacı One More ofisindeki ağaca uyarla:
-- 1) Bir kolda birden fazla kişi olabilir (One More'da sol/sağ kol altında birden çok direkt görünür).
-- 2) Aktiflik bitişi saatli olsun (One More sayacı gün:saat:dakika:saniye işler).

alter table public.binary_nodes drop constraint if exists binary_nodes_slot_uq;
drop index if exists public.binary_nodes_slot_uq;
create index if not exists binary_nodes_parent_side_idx on public.binary_nodes (parent_id, side);

alter table public.binary_nodes alter column active_until type timestamptz
  using case when active_until is null then null
    else (active_until::timestamp + interval '23 hours 59 minutes') at time zone 'Europe/Istanbul' end;

-- Üstüne / araya ekleme: 'alt' modunda o koldaki TÜM kişiler yeni kişinin altına iner.
create or replace function public.binary_insert(p_mode text, p_ref uuid, p_side text, p_keep_side text, p_row jsonb)
returns public.binary_nodes language plpgsql security invoker set search_path = '' as $$
declare
  ref public.binary_nodes%rowtype;
  new_node public.binary_nodes%rowtype;
  par uuid; sd text;
begin
  if p_mode not in ('ust', 'alt') or coalesce(p_keep_side, '') not in ('L', 'R') then raise exception 'Geçersiz ekleme'; end if;
  select * into ref from public.binary_nodes where id = p_ref for update;
  if not found then raise exception 'Kişi bulunamadı'; end if;

  if p_mode = 'alt' then
    if coalesce(p_side, '') not in ('L', 'R') then raise exception 'Kol seç'; end if;
    par := ref.id; sd := p_side;
  elsif ref.parent_id is null then par := ref.id; sd := p_keep_side;  -- tepe: önce geçici olarak altına ekle
  else par := ref.parent_id; sd := ref.side; end if;

  insert into public.binary_nodes (org_id, parent_id, side, full_name, one_more_id, career, status, entry_qv, left_qv, right_qv,
    left_cv, right_cv, phone, joined_on, active_until)
  values (ref.org_id, par, sd, p_row->>'full_name', nullif(p_row->>'one_more_id', ''), coalesce(nullif(p_row->>'career', ''), 'Guest'),
    coalesce(nullif(p_row->>'status', ''), 'aktif'), (p_row->>'entry_qv')::int, (p_row->>'left_qv')::int, (p_row->>'right_qv')::int,
    (p_row->>'left_cv')::int, (p_row->>'right_cv')::int, nullif(p_row->>'phone', ''), (nullif(p_row->>'joined_on', ''))::date,
    (nullif(p_row->>'active_until', ''))::timestamptz)
  returning * into new_node;

  if p_mode = 'alt' then
    update public.binary_nodes set parent_id = new_node.id, side = p_keep_side
      where parent_id = ref.id and side = p_side and id <> new_node.id;
  else
    update public.binary_nodes set parent_id = new_node.id, side = p_keep_side where id = ref.id;
    if ref.parent_id is null then
      update public.binary_nodes set parent_id = null, side = null, active_period = ref.active_period where id = new_node.id
        returning * into new_node;
    end if;
  end if;
  return new_node;
end $$;
revoke all on function public.binary_insert(text, uuid, text, text, jsonb) from public, anon;
grant execute on function public.binary_insert(text, uuid, text, text, jsonb) to authenticated;
