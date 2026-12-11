-- v3.27: Hızlı etkileşim kaydı ("Konuştum") ve mükerrer aday birleştirme
--
-- Tüm fonksiyonlar SECURITY INVOKER: çağıranın RLS politikaları aynen geçerli
-- (aday/etkileşim/randevu yalnızca sahibine görünür ve sahibi tarafından değişir).
-- Aşama değişikliği stage_events'e mevcut prospects_stage_log trigger'ı ile yazılır;
-- burada ayrıca stage_events'e yazılmaz (çift kayıt olmasın).
-- Hiçbir aday fiziksel olarak silinmez: birleştirilen kayıtlar deleted_at ile pasifleşir.

-- 1) Yeni etkileşim türü: "cevap" (aday cevap verdi)
alter table public.interactions drop constraint if exists interactions_kind_check;
alter table public.interactions add constraint interactions_kind_check
  check (kind = any (array['mesaj', 'cevap', 'arama', 'yuz_yuze', 'sunum', 'not']));

-- 2) Etkileşimi kaydet + son temas + sonraki takip + liste→temas, tek işlemde
--    p_follow_days null ise sonraki takip temizlenir ("Planlama").
--    Takip saati Türkiye saatiyle 10:00 (uygulamadaki addDays ile aynı).
create or replace function public.log_contact(
  p_prospect uuid,
  p_kind text,
  p_channel text default null,
  p_summary text default null,
  p_follow_days int default null
) returns public.prospects
language plpgsql
security invoker
set search_path = ''
as $$
declare
  p public.prospects;
  v_stage public.prospect_stage;
  v_summary text := nullif(btrim(coalesce(p_summary, '')), '');
begin
  if p_kind is null or p_kind <> all (array['mesaj', 'cevap', 'arama', 'yuz_yuze', 'sunum', 'not']) then
    raise exception 'Geçersiz etkileşim türü: %', p_kind using errcode = '22023';
  end if;
  if p_follow_days is not null and (p_follow_days < 0 or p_follow_days > 365) then
    raise exception 'Takip günü 0-365 arasında olmalı' using errcode = '22023';
  end if;
  if p_kind = 'not' and v_summary is null then
    raise exception 'Not için bir şey yaz' using errcode = '22023';
  end if;

  select * into p from public.prospects
   where id = p_prospect and deleted_at is null
   for update;
  if not found then
    raise exception 'Aday bulunamadı' using errcode = 'P0002';
  end if;

  insert into public.interactions (org_id, prospect_id, kind, channel, summary)
  values (p.org_id, p.id, p_kind, nullif(btrim(coalesce(p_channel, '')), ''), left(v_summary, 500));

  v_stage := p.stage;
  if p_kind <> 'not' and p.stage = 'liste' then v_stage := 'temas'; end if;
  if p_kind = 'sunum' and p.stage in ('liste', 'temas', 'davet') then v_stage := 'sunum'; end if;

  update public.prospects set
    last_contact_at = case when p_kind = 'not' then last_contact_at else now() end,
    next_follow_up_at = case when p_follow_days is null then null
      else (((now() at time zone 'Europe/Istanbul')::date + p_follow_days) + time '10:00') at time zone 'Europe/Istanbul' end,
    stage = v_stage
  where id = p.id
  returning * into p;

  return p;
end;
$$;

-- 3) Olası mükerrerler: isim (küçük harf, boşluksuz) + telefon (yalnızca rakam).
--    Telefonu olmayan kayıtlar eşleştirilmez (yanlış birleştirmeyi önlemek için).
create or replace function public.duplicate_groups()
returns table (
  org_id uuid, dup_key text, prospect_id uuid,
  n_interactions int, n_appointments int, n_tasks int, n_consents int
)
language sql
stable
security invoker
set search_path = ''
as $$
  with base as (
    select p.id, p.org_id, p.created_at,
           lower(regexp_replace(p.full_name, '[[:space:]]', '', 'g')) || '|' ||
           regexp_replace(coalesce(p.phone, ''), '[^0-9]', '', 'g') as k
      from public.prospects p
     where p.deleted_at is null
       and p.owner_id = (select auth.uid())
       and regexp_replace(coalesce(p.phone, ''), '[^0-9]', '', 'g') <> ''
  ), dup as (
    select b.org_id, b.k from base b group by b.org_id, b.k having count(*) > 1
  )
  select b.org_id, b.k, b.id,
         (select count(*)::int from public.interactions i where i.prospect_id = b.id),
         (select count(*)::int from public.appointments a where a.prospect_id = b.id),
         (select count(*)::int from public.tasks t where t.prospect_id = b.id),
         (select count(*)::int from public.consents c where c.prospect_id = b.id)
    from base b
    join dup d on d.org_id = b.org_id and d.k = b.k
   order by b.org_id, b.k, b.created_at, b.id;
$$;

-- 4) Birleştirme: p_others → p_keep.
--    notes: farklı olanlar "---" ile eklenir; interests: virgülle tekrarsız; tags: birleşim.
--    instagram/occupation/channel: ana kayıtta boşsa diğerinden doldurulur.
--    Bot CRM bağlantısı (extra.crm) ana kayıtta yoksa diğerinden taşınır.
--    interactions, appointments, tasks ve consents ana kayda taşınır; stage_events geçmiş olarak kalır.
--    Diğerleri deleted_at = now() ile pasifleşir; extra.merged_into iz bırakır,
--    ana kaydın extra.merged_from listesi birleştirilenleri (legacy_id dahil) tutar.
--    p_dry_run = true: hiçbir şey yazmaz, sonucun önizlemesini döndürür.
create or replace function public.merge_prospects(p_keep uuid, p_others uuid[], p_dry_run boolean default false)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  k public.prospects;
  o public.prospects;
  v_others uuid[];
  n_found int;
  v_notes text;
  v_int_all text;
  v_interests text;
  v_tags text[];
  v_instagram text; v_occupation text; v_channel text;
  v_last timestamptz; v_next timestamptz;
  v_crm jsonb;
  v_merged jsonb := '[]'::jsonb;
  v_now timestamptz := now();
  n_i int; n_a int; n_t int; n_c int;
begin
  v_others := array(select distinct x from unnest(coalesce(p_others, '{}')) x where x is not null and x <> p_keep);
  if cardinality(v_others) = 0 then
    raise exception 'Birleştirilecek başka kayıt yok' using errcode = '22023';
  end if;

  select * into k from public.prospects where id = p_keep and deleted_at is null for update;
  if not found then
    raise exception 'Tutulacak kayıt bulunamadı' using errcode = 'P0002';
  end if;

  perform 1 from public.prospects where id = any (v_others) for update;
  select count(*) into n_found from public.prospects
   where id = any (v_others) and deleted_at is null and org_id = k.org_id and owner_id = k.owner_id;
  if n_found <> cardinality(v_others) then
    raise exception 'Kayıtlardan bazıları bulunamadı, silinmiş ya da başka ekipte' using errcode = 'P0002';
  end if;

  v_notes := nullif(btrim(coalesce(k.notes, '')), '');
  v_int_all := coalesce(k.interests, '');
  v_tags := coalesce(k.tags, '{}');
  v_instagram := nullif(btrim(coalesce(k.instagram, '')), '');
  v_occupation := nullif(btrim(coalesce(k.occupation, '')), '');
  v_channel := nullif(btrim(coalesce(k.channel, '')), '');
  v_last := k.last_contact_at;
  v_next := k.next_follow_up_at;
  v_crm := k.extra -> 'crm';

  for o in select * from public.prospects where id = any (v_others) order by created_at, id loop
    if nullif(btrim(coalesce(o.notes, '')), '') is not null
       and (v_notes is null or position(btrim(o.notes) in v_notes) = 0) then
      v_notes := case when v_notes is null then btrim(o.notes) else v_notes || E'\n---\n' || btrim(o.notes) end;
    end if;
    v_int_all := v_int_all || ',' || coalesce(o.interests, '');
    v_tags := v_tags || coalesce(o.tags, '{}');
    v_instagram := coalesce(v_instagram, nullif(btrim(coalesce(o.instagram, '')), ''));
    v_occupation := coalesce(v_occupation, nullif(btrim(coalesce(o.occupation, '')), ''));
    v_channel := coalesce(v_channel, nullif(btrim(coalesce(o.channel, '')), ''));
    v_last := greatest(v_last, o.last_contact_at);
    v_next := coalesce(v_next, o.next_follow_up_at);
    v_crm := coalesce(v_crm, o.extra -> 'crm');
    v_merged := v_merged || jsonb_build_array(jsonb_strip_nulls(jsonb_build_object(
      'id', o.id, 'legacy_id', o.legacy_id, 'full_name', o.full_name, 'merged_at', v_now)));
  end loop;

  select string_agg(w, ', ' order by first_ord) into v_interests from (
    select min(btrim(x)) as w, min(ord) as first_ord
      from unnest(string_to_array(v_int_all, ',')) with ordinality as u(x, ord)
     where btrim(x) <> ''
     group by lower(btrim(x))
  ) s;

  v_tags := array(
    select t from unnest(v_tags) with ordinality as u(t, ord)
     where btrim(t) <> '' group by t order by min(ord)
  );

  select count(*) into n_i from public.interactions where prospect_id = any (v_others);
  select count(*) into n_a from public.appointments where prospect_id = any (v_others);
  select count(*) into n_t from public.tasks where prospect_id = any (v_others);
  select count(*) into n_c from public.consents where prospect_id = any (v_others);

  if not p_dry_run then
    update public.interactions set prospect_id = k.id where prospect_id = any (v_others);
    update public.appointments set prospect_id = k.id where prospect_id = any (v_others);
    update public.tasks set prospect_id = k.id where prospect_id = any (v_others);
    update public.consents set prospect_id = k.id where prospect_id = any (v_others);

    update public.prospects set
      deleted_at = v_now,
      extra = coalesce(extra, '{}'::jsonb) || jsonb_build_object('merged_into', k.id, 'merged_at', v_now)
     where id = any (v_others);

    update public.prospects set
      notes = v_notes,
      interests = v_interests,
      tags = v_tags,
      instagram = v_instagram,
      occupation = v_occupation,
      channel = v_channel,
      last_contact_at = v_last,
      next_follow_up_at = v_next,
      extra = coalesce(extra, '{}'::jsonb)
              || case when v_crm is not null then jsonb_build_object('crm', v_crm) else '{}'::jsonb end
              || jsonb_build_object('merged_from', coalesce(extra -> 'merged_from', '[]'::jsonb) || v_merged)
     where id = k.id;
  end if;

  return jsonb_build_object(
    'keep', k.id, 'full_name', k.full_name, 'others', to_jsonb(v_others), 'dry_run', p_dry_run,
    'notes', v_notes, 'interests', v_interests, 'tags', to_jsonb(v_tags),
    'crm_moved', (k.extra -> 'crm') is null and v_crm is not null,
    'moved', jsonb_build_object('interactions', n_i, 'appointments', n_a, 'tasks', n_t, 'consents', n_c));
end;
$$;

-- 5) Toplu birleştirme: [{keep, others:[...]}, ...] tek işlemde; biri hata verirse hiçbiri uygulanmaz.
create or replace function public.merge_prospects_bulk(p_groups jsonb, p_dry_run boolean default false)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  g jsonb;
  res jsonb := '[]'::jsonb;
  n_ids int; n_distinct int;
begin
  if jsonb_typeof(p_groups) is distinct from 'array' or jsonb_array_length(p_groups) = 0 then
    raise exception 'Grup listesi boş' using errcode = '22023';
  end if;
  if jsonb_array_length(p_groups) > 1000 then
    raise exception 'Tek seferde en fazla 1000 grup' using errcode = '22023';
  end if;
  select count(*), count(distinct id) into n_ids, n_distinct from (
    select (e ->> 'keep') as id from jsonb_array_elements(p_groups) e
    union all
    select jsonb_array_elements_text(e -> 'others') from jsonb_array_elements(p_groups) e
  ) s;
  if n_ids <> n_distinct then
    raise exception 'Bir kayıt birden fazla grupta yer alıyor' using errcode = '22023';
  end if;

  for g in select * from jsonb_array_elements(p_groups) loop
    res := res || jsonb_build_array(public.merge_prospects(
      (g ->> 'keep')::uuid,
      array(select jsonb_array_elements_text(g -> 'others'))::uuid[],
      p_dry_run));
  end loop;
  return res;
end;
$$;

-- 6) Yetkiler: yalnızca giriş yapmış kullanıcılar
revoke all on function public.log_contact(uuid, text, text, text, int) from public, anon;
revoke all on function public.duplicate_groups() from public, anon;
revoke all on function public.merge_prospects(uuid, uuid[], boolean) from public, anon;
revoke all on function public.merge_prospects_bulk(jsonb, boolean) from public, anon;
grant execute on function public.log_contact(uuid, text, text, text, int) to authenticated;
grant execute on function public.duplicate_groups() to authenticated;
grant execute on function public.merge_prospects(uuid, uuid[], boolean) to authenticated;
grant execute on function public.merge_prospects_bulk(jsonb, boolean) to authenticated;
