-- v3.35.1: "Altyapı / Alt yapı" geçenler de İş çevresi (Hakan, 14 Aralık)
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
    case when (coalesce(p_name, '') || ' ' || coalesce(p_text, '')) ~* 'beledi|BELEDİ|Beledi|aşevi|AŞEVİ|Aşevi|asevi|ASEVI|çadır|ÇADIR|Çadır|cadir|alt\s*yap|ALT\s*YAP|Alt\s*Yap' then 'İş çevresi' end
  ], null)
$$;
