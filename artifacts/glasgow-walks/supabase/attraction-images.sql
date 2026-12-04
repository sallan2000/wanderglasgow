-- Owner-run extension; requires the attraction schema and Supabase Storage.
-- Existing rows remain unchanged. Public bucket reads are handled by Storage.
-- Bound each lock wait, not lock-hold time; restore the caller's setting afterward.
select set_config('glasgow_walks.image_previous_lock_timeout', current_setting('lock_timeout'), true);
set local lock_timeout = '5s';
alter table public.glasgow_attractions
  add column if not exists image_object_key text,
  add column if not exists image_alt text,
  add column if not exists image_credit text;

do $image_constraints$
begin
  if not exists (select 1 from pg_constraint where conrelid = 'public.glasgow_attractions'::regclass and conname = 'glasgow_attractions_image_check') then
    alter table public.glasgow_attractions add constraint glasgow_attractions_image_check check (
      (image_object_key is null and image_alt is null and image_credit is null)
      or
      (image_object_key is not null and image_alt is not null
        and image_object_key ~ ('^attractions/' || encode(sha256(convert_to(id, 'UTF8')), 'hex') || '/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(jpg|png|webp)$')
        and char_length(image_alt) between 1 and 250
        and (image_credit is null or char_length(image_credit) <= 500))
    );
  end if;
  if not exists (select 1 from pg_constraint where conrelid = 'public.glasgow_attractions'::regclass and conname = 'glasgow_attractions_image_object_key_unique') then
    alter table public.glasgow_attractions add constraint glasgow_attractions_image_object_key_unique unique (image_object_key);
  end if;
end;
$image_constraints$;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('attraction-images', 'attraction-images', true, 5242880, array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do nothing;

-- Lock and inspect the existing bucket; never make a private or incompatible
-- bucket public or change its limits. The owner must resolve conflicts manually.
do $image_bucket_preflight$
declare
  b storage.buckets%rowtype;
begin
  select * into strict b from storage.buckets where id = 'attraction-images' for update;
  if b.name is distinct from 'attraction-images' or b.public is distinct from true
    or b.file_size_limit is distinct from 5242880
    or b.allowed_mime_types is null or cardinality(b.allowed_mime_types) <> 3
    or not (b.allowed_mime_types @> array['image/jpeg', 'image/png', 'image/webp']) then
    raise exception 'Cannot install attraction images: existing attraction-images bucket has incompatible visibility, name, file size limit or MIME types; no bucket settings were changed. Resolve the conflict before retrying.';
  end if;
end;
$image_bucket_preflight$;

-- Permissive grants enable admin writes; restrictive gates also prevent unrelated
-- permissive policies from granting writes to this bucket. Other buckets are untouched.
drop policy if exists "Attraction admins insert images" on storage.objects;
create policy "Attraction admins insert images" on storage.objects for insert to authenticated
  with check (bucket_id = 'attraction-images' and name ~ '^(attractions|categories)/[0-9a-f]{64}/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(jpg|png|webp)$' and (select public.is_attraction_admin()));
drop policy if exists "Attraction admins update images" on storage.objects;
create policy "Attraction admins update images" on storage.objects for update to authenticated
  using (bucket_id = 'attraction-images' and name ~ '^(attractions|categories)/[0-9a-f]{64}/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(jpg|png|webp)$' and (select public.is_attraction_admin()))
  with check (bucket_id = 'attraction-images' and name ~ '^(attractions|categories)/[0-9a-f]{64}/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(jpg|png|webp)$' and (select public.is_attraction_admin()));
drop policy if exists "Attraction admins delete images" on storage.objects;
create policy "Attraction admins delete images" on storage.objects for delete to authenticated
  using (bucket_id = 'attraction-images' and name ~ '^(attractions|categories)/[0-9a-f]{64}/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(jpg|png|webp)$' and (select public.is_attraction_admin()));

drop policy if exists "Attraction images insert gate" on storage.objects;
create policy "Attraction images insert gate" on storage.objects as restrictive for insert to public
  with check (case when bucket_id = 'attraction-images' then
    case when current_user = 'authenticated' then name ~ '^(attractions|categories)/[0-9a-f]{64}/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(jpg|png|webp)$' and (select public.is_attraction_admin()) else false end
    else true end);
drop policy if exists "Attraction images update gate" on storage.objects;
create policy "Attraction images update gate" on storage.objects as restrictive for update to public
  using (case when bucket_id = 'attraction-images' then
    case when current_user = 'authenticated' then name ~ '^(attractions|categories)/[0-9a-f]{64}/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(jpg|png|webp)$' and (select public.is_attraction_admin()) else false end
    else true end)
  with check (case when bucket_id = 'attraction-images' then
    case when current_user = 'authenticated' then name ~ '^(attractions|categories)/[0-9a-f]{64}/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(jpg|png|webp)$' and (select public.is_attraction_admin()) else false end
    else true end);
drop policy if exists "Attraction images delete gate" on storage.objects;
create policy "Attraction images delete gate" on storage.objects as restrictive for delete to public
  using (case when bucket_id = 'attraction-images' then
    case when current_user = 'authenticated' then name ~ '^(attractions|categories)/[0-9a-f]{64}/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(jpg|png|webp)$' and (select public.is_attraction_admin()) else false end
    else true end);
select set_config('lock_timeout', current_setting('glasgow_walks.image_previous_lock_timeout'), true);
