-- v3.27 veritabanı testi: log_contact + mükerrer birleştirme, authenticated rolüyle (RLS altında).
-- Supabase SQL Editor'da çalıştır. Blok bilerek "TEST_SONUCU ..." hatasıyla biter:
-- böylece geçici test kullanıcısı ve tüm test verisi GERİ ALINIR, canlı veriye dokunulmaz.
-- Beklenen: T1 stage_events_toplam=2 liste→temas=1; T2 stage_events=2; T3/T4/T6 "engellendi"; T5 kalan_grup=0.
do $$
declare
  u uuid := gen_random_uuid(); v_org uuid; pid uuid; r public.prospects; out text := '';
  n_se int; n_se_temas int; n_int int; other_pid uuid; d1 uuid; d2 uuid; res jsonb; n int;
  role_now text; exp_follow timestamptz;
begin
  insert into auth.users (id, instance_id, aud, role, email, encrypted_password, email_confirmed_at, raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
  values (u, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'nmd-test-'||u||'@example.invalid', '', now(), '{"provider":"email"}', '{"full_name":"Test Kullanıcı"}', now(), now());
  select m.org_id into v_org from public.memberships m where m.user_id = u limit 1;
  out := out || format('[kurulum] ekip=%s; ', v_org is not null);
  select id into other_pid from public.prospects where owner_id <> u and deleted_at is null limit 1;

  perform set_config('request.jwt.claims', json_build_object('sub', u, 'role', 'authenticated')::text, true);
  execute 'set local role authenticated';
  select current_user into role_now;
  out := out || format('[rol] current_user=%s auth.uid_eşleşti=%s; ', role_now, auth.uid() = u);

  -- T1: liste aşamasında aday, "Mesaj gönderdim" + 4 gün
  insert into public.prospects (org_id, full_name, phone, channel) values (v_org, 'Test Aday', '0532 000 00 00', 'WhatsApp') returning id into pid;
  r := public.log_contact(pid, 'mesaj', 'WhatsApp', 'Merhaba yazdım', 4);
  select count(*), count(*) filter (where from_stage = 'liste' and to_stage = 'temas') into n_se, n_se_temas from public.stage_events where prospect_id = pid;
  select count(*) into n_int from public.interactions where prospect_id = pid;
  exp_follow := (((now() at time zone 'Europe/Istanbul')::date + 4) + time '10:00') at time zone 'Europe/Istanbul';
  out := out || format('[T1 log_contact] aşama=%s stage_events_toplam=%s liste→temas=%s interactions=%s last_contact_şimdi=%s takip_4gün_10:00TR=%s; ',
    r.stage, n_se, n_se_temas, n_int, r.last_contact_at = now(), r.next_follow_up_at = exp_follow);

  -- T2: temas'tayken yeni kayıt aşama olayı üretmez
  r := public.log_contact(pid, 'cevap', 'WhatsApp', null, 2);
  select count(*) into n from public.stage_events where prospect_id = pid;
  out := out || format('[T2 tekrar] aşama=%s stage_events=%s tür_cevap_kabul=%s; ', r.stage, n,
    exists(select 1 from public.interactions where prospect_id = pid and kind = 'cevap'));

  -- T3: başkasının adayı (RLS gizler)
  begin
    perform public.log_contact(other_pid, 'mesaj', null, null, 2);
    out := out || '[T3] HATA: erişebildi!; ';
  exception when others then out := out || format('[T3 başkasının adayı] engellendi: %s; ', sqlerrm); end;

  -- T4: istemci stage_events'e doğrudan yazamaz
  begin
    insert into public.stage_events (org_id, prospect_id, owner_id, to_stage) values (v_org, pid, u, 'davet');
    out := out || '[T4] HATA: yazabildi!; ';
  exception when others then out := out || format('[T4 stage_events insert] engellendi: %s; ', sqlerrm); end;

  -- T5: mükerrer grup → önizleme → birleştirme
  insert into public.prospects (org_id, full_name, phone, notes, interests, tags, created_at) values (v_org, 'Ayşe Yılmaz', '0532 111 22 33', 'Not A', 'yoga, beslenme', '{aile}', now() - interval '1 day') returning id into d1;
  insert into public.prospects (org_id, full_name, phone, notes, interests, tags) values (v_org, 'ayşe  yılmaz', '05321112233', 'Not B', 'Beslenme, koşu', '{!,aile}') returning id into d2;
  insert into public.interactions (org_id, prospect_id, kind, summary) values (v_org, d2, 'arama', 'd2 araması');
  insert into public.appointments (org_id, prospect_id, title, starts_at) values (v_org, d2, 'd2 sunum', now() + interval '2 day');
  select count(distinct dup_key) into n from public.duplicate_groups();
  out := out || format('[T5 grup] mükerrer_grup=%s; ', n);
  res := public.merge_prospects_bulk(jsonb_build_array(jsonb_build_object('keep', d1, 'others', jsonb_build_array(d2))), true);
  out := out || format('[T5 önizleme] taşınacak=%s ilgi=%s etiket=%s d2_hala_aktif=%s; ', res->0->'moved', res->0->>'interests', res->0->'tags',
    exists(select 1 from public.prospects where id = d2 and deleted_at is null));
  res := public.merge_prospects_bulk(jsonb_build_array(jsonb_build_object('keep', d1, 'others', jsonb_build_array(d2))), false);
  out := out || format('[T5 birleştir] d2_soft_delete=%s d2_fiziksel_duruyor=%s etkileşim=%s randevu=%s notlar=%s kalan_grup=%s; ',
    (select deleted_at is not null from public.prospects where id = d2),
    exists(select 1 from public.prospects where id = d2),
    (select count(*) from public.interactions where prospect_id = d1),
    (select count(*) from public.appointments where prospect_id = d1),
    (select replace(notes, E'\n', ' ') from public.prospects where id = d1),
    (select count(*) from public.duplicate_groups()));

  -- T6: başkasının kaydını birleştirmeye çalışmak
  begin
    perform public.merge_prospects(d1, array[other_pid], false);
    out := out || '[T6] HATA: başkasının kaydını birleştirdi!; ';
  exception when others then out := out || format('[T6 başkasının kaydı] engellendi: %s; ', sqlerrm); end;

  raise exception 'TEST_SONUCU %', out;
end $$;
