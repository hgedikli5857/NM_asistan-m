-- Ekip üyesi profil sayfası: resim, biyografi, neden, hayaller, hedefler, güçlü yönler
alter table public.profiles
  add column if not exists avatar_path text,
  add column if not exists bio text,
  add column if not exists why text,
  add column if not exists dreams text,
  add column if not exists motto text,
  add column if not exists city text,
  add column if not exists instagram text,
  add column if not exists one_more_id text,
  add column if not exists nm_since date,
  add column if not exists strengths text[] not null default '{}',
  add column if not exists goals jsonb not null default '[]'::jsonb,
  add column if not exists show_contact boolean not null default true;

alter table public.profiles drop constraint if exists profiles_profil_len;
alter table public.profiles add constraint profiles_profil_len check (
  coalesce(length(bio), 0) <= 1200 and coalesce(length(why), 0) <= 600 and coalesce(length(dreams), 0) <= 1200
  and coalesce(length(motto), 0) <= 160 and coalesce(length(city), 0) <= 60 and coalesce(length(instagram), 0) <= 60
  and coalesce(length(one_more_id), 0) <= 20 and coalesce(length(avatar_path), 0) <= 200
  and coalesce(array_length(strengths, 1), 0) <= 8 and jsonb_typeof(goals) = 'array' and jsonb_array_length(goals) <= 8);

-- Profil resmi: herkese açık okunur (yalnızca dosya yolunu bilen görür), herkes yalnızca kendi klasörüne yazar
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('avatar', 'avatar', true, 1048576, array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do update set public = true, file_size_limit = 1048576, allowed_mime_types = array['image/jpeg', 'image/png', 'image/webp'];

drop policy if exists "avatar: kendi klasörüme yükle" on storage.objects;
create policy "avatar: kendi klasörüme yükle" on storage.objects for insert to authenticated
  with check (bucket_id = 'avatar' and (storage.foldername(name))[1] = (select auth.uid())::text);
drop policy if exists "avatar: kendi dosyamı güncelle" on storage.objects;
create policy "avatar: kendi dosyamı güncelle" on storage.objects for update to authenticated
  using (bucket_id = 'avatar' and (storage.foldername(name))[1] = (select auth.uid())::text);
drop policy if exists "avatar: kendi dosyamı sil" on storage.objects;
create policy "avatar: kendi dosyamı sil" on storage.objects for delete to authenticated
  using (bucket_id = 'avatar' and (storage.foldername(name))[1] = (select auth.uid())::text);

-- Profil sayfası özet sayıları: yalnızca kendim ya da aynı ekipteki biri okuyabilir
create or replace function public.profile_stats(p_user uuid)
returns table(academy_done int, joined_at timestamptz, sponsor_name text, team_size int)
language plpgsql stable security definer set search_path = '' as $$
begin
  if p_user <> (select auth.uid()) and not private.shares_org_with(p_user) then return; end if;
  return query select
    (select count(*)::int from public.academy_progress a where a.user_id = p_user),
    (select min(m.joined_at) from public.memberships m where m.user_id = p_user),
    (select p.full_name from public.memberships m join public.profiles p on p.id = m.sponsor_user_id
      where m.user_id = p_user and m.sponsor_user_id is not null and m.sponsor_user_id <> p_user order by m.joined_at limit 1),
    (select count(distinct m.user_id)::int from public.memberships m where m.sponsor_user_id = p_user and m.user_id <> p_user and m.status = 'active');
end $$;
revoke all on function public.profile_stats(uuid) from public, anon;
grant execute on function public.profile_stats(uuid) to authenticated;

-- Silme (eski resmi kaldırma) için kendi dosyalarımı görebilmeliyim
drop policy if exists "avatar: kendi dosyalarımı gör" on storage.objects;
create policy "avatar: kendi dosyalarımı gör" on storage.objects for select to authenticated
  using (bucket_id = 'avatar' and (storage.foldername(name))[1] = (select auth.uid())::text);
