-- v3.32: Aramalar → Google Takvim ve hatırlatma
--
-- Uygulama (İletişim → Aramalar) önümüzdeki 14 günün arama listesini hesaplar ve
-- call_plan tablosuna yazar. Mevcut takvim köprüsü (gcal_feed) bunları "NM Departmanı"
-- takvimine her gün tek etkinlik olarak koyar: "Aranacaklar (N)", seçilen saatte,
-- 1 dakika önce bildirim. O gün için arama listesi varsa eski tüm gün "Takip: N kişi"
-- etkinliği yazılmaz (aynı kişiler iki kez görünmesin).
-- Apps Script tarafında değişiklik gerekmez.

-- 1) Arama planı: kişi başına gün başına tek satır
create table if not exists public.call_plan (
  owner_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  org_id uuid not null references public.organizations(id) on delete cascade,
  day date not null,
  remind_at time not null default '10:00',
  people jsonb not null default '[]'::jsonb,
  updated_at timestamptz not null default now(),
  primary key (owner_id, day),
  constraint call_plan_people_array check (jsonb_typeof(people) = 'array' and jsonb_array_length(people) <= 200)
);
alter table public.call_plan enable row level security;
drop policy if exists "arama planı: sahibi" on public.call_plan;
create policy "arama planı: sahibi" on public.call_plan for all to authenticated
  using (owner_id = (select auth.uid()) and private.is_org_member(org_id))
  with check (owner_id = (select auth.uid()) and private.is_org_member(org_id));

-- Takvim köprüsü değişikliği 1 dakika içinde görsün
drop trigger if exists gcal_bump_call on public.call_plan;
create trigger gcal_bump_call after insert or delete or update on public.call_plan
  for each row execute function private.gcal_bump();

-- 2) Planı tek işlemde yenile: bugünden itibaren eski satırlar silinir, yenileri yazılır.
--    p_days: [{ "day": "2026-12-14", "people": [{ "n": "Ad", "t": "0555...", "f": true }] }]
--    Boş dizi = takvimi kapat (bugünden sonraki tüm satırlar silinir).
create or replace function public.save_call_plan(p_org uuid, p_remind_at time, p_days jsonb)
returns int
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_today date := (now() at time zone 'Europe/Istanbul')::date;
  n int;
begin
  if jsonb_typeof(p_days) <> 'array' or jsonb_array_length(p_days) > 31 then
    raise exception 'Geçersiz plan' using errcode = '22023';
  end if;
  delete from public.call_plan where owner_id = (select auth.uid()) and day >= v_today;
  insert into public.call_plan (owner_id, org_id, day, remind_at, people)
  select (select auth.uid()), p_org, (d->>'day')::date, coalesce(p_remind_at, '10:00'), d->'people'
    from jsonb_array_elements(p_days) d
   where (d->>'day')::date between v_today and v_today + 30
     and jsonb_typeof(d->'people') = 'array' and jsonb_array_length(d->'people') > 0
  on conflict (owner_id, day) do update set remind_at = excluded.remind_at, people = excluded.people, updated_at = now();
  get diagnostics n = row_count;
  delete from public.call_plan where owner_id = (select auth.uid()) and day < v_today - 7;
  return n;
end;
$$;

-- 3) Takvim akışına "Aranacaklar" eklenir (geri kalanı öncekiyle aynı)
create or replace function public.gcal_feed(p_token text)
 returns jsonb
 language plpgsql
 security definer
 set search_path to ''
as $function$
declare lk private.gcal_links%rowtype; v_today date := (now() at time zone 'Europe/Istanbul')::date; items jsonb;
  k_lbl constant jsonb := '{"sunum":"Sunum","birebir":"Birebir","etkinlik":"Etkinlik","egitim":"Eğitim","toplanti":"Toplantı"}';
begin
  select * into lk from private.gcal_links
   where token_hash = encode(sha256(convert_to(coalesce(p_token,''), 'UTF8')), 'hex');
  if not found then raise exception 'gecersiz_anahtar'; end if;

  with
  ap as (
    select jsonb_build_object('id', 'ap:' || a.id, 'type', 'timed',
      'title', coalesce(k_lbl->>a.kind, initcap(a.kind)) || ': ' || coalesce(nullif(a.title,''), p.full_name, 'Randevu')
               || case when a.status = 'yapildi' then ' ✓' else '' end,
      'start', a.starts_at, 'end', a.starts_at + make_interval(mins => coalesce(nullif(a.duration_min,0), 60)),
      'location', coalesce(a.location, ''),
      'description', concat_ws(E'\n', case when p.full_name is not null then 'Aday: ' || p.full_name end,
                                      case when a.is_team_event then 'Ekip etkinliği' end, nullif(a.notes,'')),
      'reminder', case when a.status = 'planli' then 30 end) j
    from public.appointments a left join public.prospects p on p.id = a.prospect_id
    where (a.owner_id = lk.user_id or (a.is_team_event and a.org_id = lk.org_id))
      and coalesce(a.status,'') not in ('iptal')
      and a.starts_at >= v_today - 7 and a.starts_at < v_today + 61),
  ar as (
    select jsonb_build_object('id', 'ar:' || c.day, 'type', 'timed',
      'title', '📞 Aranacaklar (' || jsonb_array_length(c.people) || ')',
      'start', (c.day + c.remind_at) at time zone 'Europe/Istanbul',
      'end', ((c.day + c.remind_at) at time zone 'Europe/Istanbul') + interval '30 minutes',
      'location', '', 'reminder', 1,
      'description', (select string_agg('• ' || coalesce(x->>'n', 'Kişi')
                                        || case when coalesce(x->>'t', '') <> '' then ' – ' || (x->>'t') else '' end
                                        || case when (x->>'f')::boolean then ' (takip günü)' else '' end, E'\n')
                        from jsonb_array_elements(c.people) x)
                     || E'\n\nAyrıntı: NM Departmanı → İletişim → Aramalar') j
    from public.call_plan c
    where c.owner_id = lk.user_id and c.day between v_today - 7 and v_today + 14
      and jsonb_array_length(c.people) > 0),
  tk as (
    select jsonb_build_object('id', 'tk:' || d, 'type', 'allday', 'date', d,
      'title', 'Takip: ' || count(*) || ' kişi' || case when bool_or(late) then ' (gecikenler dahil)' else '' end,
      'description', string_agg('• ' || full_name || case when late then ' (gecikmiş)' else '' end, E'\n' order by late desc, full_name)
                     || E'\n\nAyrıntı: NM Departmanı → İletişim → Bugün') j
    from (select greatest((x.next_follow_up_at at time zone 'Europe/Istanbul')::date, v_today) d,
                 (x.next_follow_up_at at time zone 'Europe/Istanbul')::date < v_today late, x.full_name
          from public.prospects x
          where x.owner_id = lk.user_id and x.deleted_at is null and x.next_follow_up_at is not null
            and x.stage::text not in ('pasif','is_ortagi')
            and x.next_follow_up_at > now() - interval '30 days'
            and (x.next_follow_up_at at time zone 'Europe/Istanbul')::date < v_today + 15) f
    where not exists (select 1 from public.call_plan c
                       where c.owner_id = lk.user_id and c.day = f.d and jsonb_array_length(c.people) > 0)
    group by d),
  gt as (
    select jsonb_build_object('id', 'gt:' || t.id, 'type', 'allday', 'date', t.due_date,
      'title', 'Görev: ' || t.title, 'description', coalesce('Aday: ' || p.full_name, '')) j
    from public.tasks t left join public.prospects p on p.id = t.prospect_id
    where t.owner_id = lk.user_id and t.done_at is null and t.due_date between v_today - 7 and v_today + 60),
  ic as (
    select jsonb_build_object('id', 'ic:' || c.id, 'type', 'timed',
      'start', ((c.planned_for + c.post_time) at time zone 'Europe/Istanbul'),
      'end', ((c.planned_for + c.post_time) at time zone 'Europe/Istanbul') + interval '30 minutes', 'reminder', 15, 'location', '',
      'title', 'İçerik (' || case c.format when 'karusel' then 'Karusel' when 'reels' then 'Reels' when 'hikaye' then 'Hikâye' else 'Gönderi' end || '): ' || coalesce(nullif(c.topic,''), 'Paylaşım')
               || case when c.status = 'yayinda' or c.published_at is not null then ' ✓' else '' end,
      'description', concat_ws(E'\n', 'Durum: ' || coalesce(c.status,''), c.ig_permalink)) j
    from public.content_posts c
    where c.owner_id = lk.user_id and c.planned_for between v_today - 7 and v_today + 60)
  select coalesce(jsonb_agg(j), '[]'::jsonb) into items
  from (select j from ap union all select j from ar union all select j from tk union all select j from gt union all select j from ic) u;

  update private.gcal_links set last_at = now(), last_count = jsonb_array_length(items) where user_id = lk.user_id;
  return jsonb_build_object('from', v_today - 7, 'to', v_today + 61, 'items', items);
end $function$;
