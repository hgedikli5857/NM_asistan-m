-- v3.35: İsim ya da not değişince kurala göre otomatik etiket
--
-- Hakan'ın kuralları (14 Aralık):
--   adında "Misafir"                                  → Misafir
--   adında "Müşteri"                                  → Müşteri
--   adı "!" ile başlıyor                              → Cemaat
--   ad, not, meslek ya da ilgi alanında Belediye / Aşevi / Çadır → İş çevresi
-- Yeni kayıtta ve ad/not/meslek/ilgi alanı değişince çalışır (uygulama, CRM senkronu, içe aktarma; hepsi).
-- Eşleşen etiket eklenir. Bir kural eski kayıtta eşleşip yenisinde eşleşmiyorsa
-- o etiket kaldırılır (elle verilmiş etiketlere dokunulmaz). En fazla 10 etiket.

create or replace function private.rule_tags(p_name text, p_text text)
returns text[]
language sql
immutable
set search_path = ''
as $$
  select array_remove(array[
    case when coalesce(p_name, '') ~* 'misafir|MİSAFİR' then 'Misafir' end,
    case when coalesce(p_name, '') ~* 'm[üu]şteri|MÜŞTERİ' then 'Müşteri' end,
    case when coalesce(p_name, '') ~ '^\s*!' then 'Cemaat' end,
    case when (coalesce(p_name, '') || ' ' || coalesce(p_text, '')) ~* 'beledi|BELEDİ|Beledi|aşevi|AŞEVİ|Aşevi|asevi|ASEVI|çadır|ÇADIR|Çadır|cadir' then 'İş çevresi' end
  ], null)
$$;

create or replace function private.prospects_rule_tags()
returns trigger
language plpgsql
security definer  -- yalnızca NEW satırını değiştirir, tabloya dokunmaz
set search_path = ''
as $$
declare
  v_new text[] := private.rule_tags(new.full_name, concat_ws(' ', new.notes, new.occupation, new.interests));
  v_old text[] := '{}';
  v_tags text[];
begin
  if tg_op = 'UPDATE' then
    v_old := private.rule_tags(old.full_name, concat_ws(' ', old.notes, old.occupation, old.interests));
  end if;
  -- eski kuralda olup yenide olmayanları kaldır, yenileri ekle (sıra korunur)
  v_tags := array(select t from unnest(coalesce(new.tags, '{}')) with ordinality x(t, i)
                   where not (t = any (v_old) and not t = any (v_new)) order by i);
  v_tags := v_tags || array(select t from unnest(v_new) t where not t = any (v_tags));
  if cardinality(v_tags) > 10 then v_tags := v_tags[1:10]; end if;
  if v_tags is distinct from coalesce(new.tags, '{}') then new.tags := v_tags; end if;
  return new;
end;
$$;

drop trigger if exists prospects_rule_tags on public.prospects;
create trigger prospects_rule_tags
  before insert or update of full_name, notes, occupation, interests on public.prospects
  for each row execute function private.prospects_rule_tags();
