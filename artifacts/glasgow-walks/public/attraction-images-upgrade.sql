begin;
-- Stop snapshot validator for fresh or already configured curated-walk storage.
-- Serialize the check with walk writes until the surrounding migration commits.
-- lock_timeout bounds the wait to acquire the lock, not how long it is held.
-- Do not silently invalidate legacy rows when replacing the immutable function.
do $walk_attraction_id_preflight$
declare
  previous_lock_timeout text := current_setting('lock_timeout');
begin
  if to_regclass('public.glasgow_curated_walks') is not null then
    perform set_config('lock_timeout', '5s', true);
    lock table public.glasgow_curated_walks in access exclusive mode;
    perform set_config('lock_timeout', previous_lock_timeout, true);
    if exists (
      select 1 from public.glasgow_curated_walks w
      cross join lateral jsonb_array_elements(case when jsonb_typeof(w.stops) = 'array' then w.stops else '[]'::jsonb end) s
      where s ? 'attractionId' and (jsonb_typeof(s->'attractionId') is distinct from 'string'
        or char_length(s->>'attractionId') not between 1 and 200)
    ) then
      raise exception 'Cannot install walk validator: existing curated walk stops contain an invalid attractionId (must be a string of 1–200 characters). Repair those rows before retrying.';
    end if;
  end if;
end;
$walk_attraction_id_preflight$;

create or replace function public.glasgow_valid_walk_stops(value jsonb)
returns boolean language plpgsql immutable set search_path = '' as $$
declare
  s jsonb;
  access_details jsonb;
  access_field text;
begin
  if jsonb_typeof(value) is distinct from 'array' or jsonb_array_length(value) > 30 then return false; end if;
  for s in select jsonb_array_elements(value) loop
    if jsonb_typeof(s) is distinct from 'object'
      or jsonb_typeof(s->'name') is distinct from 'string'
      or char_length(btrim(s->>'name')) not between 2 and 200
      or jsonb_typeof(s->'place') is distinct from 'string'
      or char_length(s->>'place') > 300
      or jsonb_typeof(s->'story') is distinct from 'string'
      or char_length(btrim(s->>'story')) not between 10 and 5000
      or jsonb_typeof(s->'lat') is distinct from 'number'
      or jsonb_typeof(s->'lon') is distinct from 'number' then return false; end if;
    if (s->>'lat')::double precision not between -90 and 90
      or (s->>'lon')::double precision not between -180 and 180 then return false; end if;
    if s ? 'attractionId' and (jsonb_typeof(s->'attractionId') is distinct from 'string'
      or char_length(s->>'attractionId') not between 1 and 200) then return false; end if;
    -- Older stops omit access; when present, validate the editor snapshot.
    if s ? 'access' then
      access_details := s->'access';
      if jsonb_typeof(access_details) is distinct from 'object' then return false; end if;
      foreach access_field in array array['stepFree', 'accessibleToilet', 'seating'] loop
        if jsonb_typeof(access_details->access_field) is distinct from 'string'
          or access_details->>access_field not in ('unknown', 'yes', 'no') then return false; end if;
      end loop;
      if jsonb_typeof(access_details->'notes') is distinct from 'string'
        or char_length(btrim(access_details->>'notes')) > 1500 then return false; end if;
    end if;
  end loop;
  return true;
exception when others then return false;
end;
$$;
revoke all on function public.glasgow_valid_walk_stops(jsonb) from public;
grant execute on function public.glasgow_valid_walk_stops(jsonb) to anon, authenticated;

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

-- Backfill once only: re-running must not resurrect a deliberately deleted photo.
do $image_gallery_install$
begin
  if not exists (select 1 from information_schema.columns where table_schema='public' and table_name='glasgow_attractions' and column_name='images') then
    alter table public.glasgow_attractions add column images jsonb not null default '[]'::jsonb;
    update public.glasgow_attractions set images = jsonb_build_array(jsonb_build_object(
      'key', image_object_key, 'alt', image_alt, 'credit', coalesce(image_credit, '')))
      where image_object_key is not null;
  end if;
end;
$image_gallery_install$;

create or replace function public.glasgow_valid_attraction_images(attraction_id text, value jsonb)
returns boolean language plpgsql immutable set search_path = '' as $$
declare item jsonb; keys text[] := array[]::text[]; k text;
begin
  if value is null or jsonb_typeof(value) <> 'array' then return false; end if;
  if jsonb_array_length(value) > 20 then return false; end if;
  for item in select * from jsonb_array_elements(value) loop
    if jsonb_typeof(item) <> 'object' or jsonb_typeof(item->'key') is distinct from 'string'
       or jsonb_typeof(item->'alt') is distinct from 'string' or jsonb_typeof(item->'credit') is distinct from 'string' then return false; end if;
    k := item->>'key';
    if k !~ ('^attractions/' || encode(sha256(convert_to(attraction_id, 'UTF8')), 'hex') || '/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(jpg|png|webp)$')
      or char_length(item->>'alt') not between 1 and 250
      or char_length(item->>'credit') > 500 or k = any(keys) then return false; end if;
    keys := array_append(keys, k);
  end loop;
  return true;
end;
$$;

do $image_gallery_constraint$
begin
  if not exists (select 1 from pg_constraint where conrelid='public.glasgow_attractions'::regclass and conname='glasgow_attractions_images_check') then
    alter table public.glasgow_attractions add constraint glasgow_attractions_images_check check (public.glasgow_valid_attraction_images(id, images));
  end if;
end;
$image_gallery_constraint$;

-- Synchronize legacy single-image writers and the ordered gallery atomically.
create or replace function public.glasgow_sync_attraction_images()
returns trigger language plpgsql set search_path = '' as $$
declare rest jsonb := '[]'::jsonb;
begin
  if tg_op = 'INSERT' then
    if new.images = '[]'::jsonb and new.image_object_key is not null then
      new.images := jsonb_build_array(jsonb_build_object('key',new.image_object_key,'alt',new.image_alt,'credit',coalesce(new.image_credit,'')));
    end if;
  elsif new.images is not distinct from old.images and
        (new.image_object_key, new.image_alt, new.image_credit) is distinct from (old.image_object_key, old.image_alt, old.image_credit) then
    select coalesce(jsonb_agg(element order by ordinal), '[]'::jsonb) into rest
      from jsonb_array_elements(old.images) with ordinality as x(element,ordinal)
      where ordinal > 1 and element->>'key' is distinct from new.image_object_key;
    if new.image_object_key is null then
      if new.image_alt is not null or new.image_credit is not null then return new; end if;
      -- Old single-photo clients expect clearing the photo to remove it entirely.
      new.images := '[]'::jsonb;
    else
      new.images := jsonb_build_array(jsonb_build_object('key',new.image_object_key,'alt',new.image_alt,'credit',coalesce(new.image_credit,''))) || rest;
    end if;
  end if;
  if jsonb_typeof(new.images) = 'array' then
    new.image_object_key := new.images->0->>'key';
    new.image_alt := new.images->0->>'alt';
    new.image_credit := new.images->0->>'credit';
  end if;
  return new;
end;
$$;
drop trigger if exists attraction_image_gallery_sync on public.glasgow_attractions;
create trigger attraction_image_gallery_sync before insert or update on public.glasgow_attractions
  for each row execute function public.glasgow_sync_attraction_images();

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

commit;
notify pgrst, 'reload schema';
