-- Akademi: bir materyale ilgili diğer materyalleri bağla (ör. Davet Rehberi → davet videoları)
alter table public.academy_items add column if not exists related_ids uuid[] not null default '{}';
alter table public.academy_items drop constraint if exists academy_items_related_max;
alter table public.academy_items add constraint academy_items_related_max check (coalesce(array_length(related_ids, 1), 0) <= 40);
