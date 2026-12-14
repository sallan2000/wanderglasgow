-- Wander Glasgow: run the generated public/setup.sql in your Supabase SQL Editor.
-- Uses a dedicated table/private schema; does not replace any existing database.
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


create schema if not exists glasgow_walks_private;
revoke all on schema glasgow_walks_private from public, anon, authenticated;

create table if not exists glasgow_walks_private.admin_users (
  user_id uuid primary key references auth.users(id) on delete cascade
);
create table if not exists glasgow_walks_private.seed_history (
  seed_key text primary key,
  applied_at timestamptz not null default now()
);
revoke all on all tables in schema glasgow_walks_private from public, anon, authenticated;

create or replace function public.is_attraction_admin()
returns boolean language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from glasgow_walks_private.admin_users where user_id = (select auth.uid())
  );
$$;
revoke all on function public.is_attraction_admin() from public;
grant execute on function public.is_attraction_admin() to anon, authenticated;

create table if not exists public.glasgow_attractions (
  id text primary key check (char_length(id) between 1 and 200),
  name text not null check (char_length(btrim(name)) between 2 and 200),
  description text not null check (char_length(btrim(description)) between 10 and 5000),
  place text not null default '' check (char_length(place) <= 300),
  theme text not null,
  latitude double precision not null check (latitude between -90 and 90),
  longitude double precision not null check (longitude between -180 and 180),
  published boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index if not exists glasgow_attractions_name_unique
  on public.glasgow_attractions (lower(btrim(name)));

create or replace function glasgow_walks_private.attraction_timestamps()
returns trigger language plpgsql set search_path = '' as $$
begin
  new.updated_at := clock_timestamp();
  if TG_OP = 'UPDATE' then new.created_at := old.created_at;
  else new.created_at := clock_timestamp(); end if;
  return new;
end;
$$;
revoke all on function glasgow_walks_private.attraction_timestamps() from public, anon, authenticated;
drop trigger if exists attraction_timestamps on public.glasgow_attractions;
create trigger attraction_timestamps before insert or update on public.glasgow_attractions
  for each row execute function glasgow_walks_private.attraction_timestamps();

alter table public.glasgow_attractions enable row level security;
revoke all on public.glasgow_attractions from public, anon, authenticated;
grant select on public.glasgow_attractions to anon, authenticated;
grant insert, update, delete on public.glasgow_attractions to authenticated;

drop policy if exists "Visitors read published attractions" on public.glasgow_attractions;
create policy "Visitors read published attractions" on public.glasgow_attractions
  for select to anon, authenticated using (published = true);
drop policy if exists "Authorised administrators manage attractions" on public.glasgow_attractions;
create policy "Authorised administrators manage attractions" on public.glasgow_attractions
  for all to authenticated using ((select public.is_attraction_admin()))
  with check ((select public.is_attraction_admin()));

-- The generated setup script appends the one-time catalogue seed and COMMIT.
-- Owner-run extension. Requires the original attraction schema.
-- Only adds fields/checks; does not change rows, grants, policies or authorisation.
alter table public.glasgow_attractions
  add column if not exists step_free_access text not null default 'unknown',
  add column if not exists accessible_toilet text not null default 'unknown',
  add column if not exists seating text not null default 'unknown',
  add column if not exists access_notes text not null default '';

do $access_constraints$
begin
  if not exists (select 1 from pg_constraint where conrelid = 'public.glasgow_attractions'::regclass and conname = 'glasgow_attractions_access_check') then
    alter table public.glasgow_attractions add constraint glasgow_attractions_access_check check (
      step_free_access in ('unknown', 'yes', 'no')
      and accessible_toilet in ('unknown', 'yes', 'no')
      and seating in ('unknown', 'yes', 'no')
      and char_length(btrim(access_notes)) <= 1500
    );
  end if;
end;
$access_constraints$;
-- Custom attraction categories. Re-running this preserves attractions and admin access.
-- Included in fresh setup.sql and in the standalone categories-upgrade.sql.
do $setup_categories$
begin
  if pg_catalog.to_regclass('public.glasgow_attraction_categories') is null then
    create table public.glasgow_attraction_categories (
      name text primary key check (
        name = btrim(name) and char_length(name) between 2 and 40
        and lower(name) <> 'all'
      ),
      created_at timestamptz not null default now()
    );
    insert into public.glasgow_attraction_categories (name)
      values ('Art'), ('Music'), ('History'), ('Sport');
  end if;
end;
$setup_categories$;
create unique index if not exists glasgow_attraction_categories_name_unique
  on public.glasgow_attraction_categories (lower(name));

-- Optional public category image metadata. The version is server-owned and
-- changes for every image write, including a write that repeats the same values.
select set_config('glasgow_walks.category_image_previous_lock_timeout', current_setting('lock_timeout'), true);
set local lock_timeout = '5s';
alter table public.glasgow_attraction_categories
  add column if not exists image_key text,
  add column if not exists image_alt text,
  add column if not exists image_credit text,
  add column if not exists image_version uuid not null default gen_random_uuid();
do $category_image_constraints$
begin
  if not exists (select 1 from pg_constraint where conrelid = 'public.glasgow_attraction_categories'::regclass and conname = 'glasgow_categories_image_check') then
    alter table public.glasgow_attraction_categories add constraint glasgow_categories_image_check check (
      (image_key is null and image_alt is null and image_credit is null)
      or (image_key is not null and image_alt is not null
        and image_key ~ ('^categories/' || encode(sha256(convert_to(name, 'UTF8')), 'hex') || '/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(jpg|png|webp)$')
        and char_length(image_alt) between 1 and 250
        and (image_credit is null or char_length(image_credit) <= 500))
    );
  end if;
end;
$category_image_constraints$;
create or replace function glasgow_walks_private.version_category_image()
returns trigger language plpgsql set search_path = '' as $$
begin
  new.image_version := gen_random_uuid();
  return new;
end;
$$;
revoke all on function glasgow_walks_private.version_category_image() from public, anon, authenticated;
drop trigger if exists version_category_image on public.glasgow_attraction_categories;
create trigger version_category_image before insert or update of image_key, image_alt, image_credit, image_version
  on public.glasgow_attraction_categories for each row execute function glasgow_walks_private.version_category_image();
select set_config('lock_timeout', current_setting('glasgow_walks.category_image_previous_lock_timeout'), true);

alter table public.glasgow_attraction_categories enable row level security;
revoke all on public.glasgow_attraction_categories from public, anon, authenticated;
grant select on public.glasgow_attraction_categories to anon, authenticated;
grant insert on public.glasgow_attraction_categories to authenticated;
grant update (image_key, image_alt, image_credit) on public.glasgow_attraction_categories to authenticated;
drop policy if exists "Authorised administrators update category images" on public.glasgow_attraction_categories;
create policy "Authorised administrators update category images" on public.glasgow_attraction_categories
  for update to authenticated using ((select public.is_attraction_admin()))
  with check ((select public.is_attraction_admin()));
drop policy if exists "Category image update gate" on public.glasgow_attraction_categories;
create policy "Category image update gate" on public.glasgow_attraction_categories as restrictive
  for update to public using (case when current_user = 'authenticated' then (select public.is_attraction_admin()) else false end)
  with check (case when current_user = 'authenticated' then (select public.is_attraction_admin()) else false end);

drop policy if exists "Visitors read attraction categories" on public.glasgow_attraction_categories;
create policy "Visitors read attraction categories" on public.glasgow_attraction_categories
  for select to anon, authenticated using (true);
drop policy if exists "Authorised administrators add categories" on public.glasgow_attraction_categories;
create policy "Authorised administrators add categories" on public.glasgow_attraction_categories
  for insert to authenticated with check ((select public.is_attraction_admin()));

-- Upgrade the original four-value check to a reference to the shared category list.
alter table public.glasgow_attractions drop constraint if exists glasgow_attractions_theme_check;
alter table public.glasgow_attractions drop constraint if exists glasgow_attractions_theme_fkey;
alter table public.glasgow_attractions add constraint glasgow_attractions_theme_fkey
  foreign key (theme) references public.glasgow_attraction_categories(name)
  on update cascade on delete restrict;

-- Keep the former single-category field as a compatibility mirror of the
-- first category. Older clients can still read and write it during rollout.
alter table public.glasgow_attractions add column if not exists categories text[];
update public.glasgow_attractions set categories = array[theme] where categories is null;
alter table public.glasgow_attractions alter column categories set not null;
create index if not exists glasgow_attractions_categories_idx on public.glasgow_attractions using gin (categories);

create or replace function glasgow_walks_private.sync_attraction_categories()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  matched bigint;
begin
  if TG_OP = 'INSERT' and new.categories is null then
    new.categories := array[new.theme];
  elsif TG_OP = 'UPDATE' and new.categories is not distinct from old.categories then
    if new.theme is not distinct from old.theme then return new; end if;
    -- A legacy update replaces the first assignment without losing others.
    new.categories := array_prepend(new.theme, array_remove(array_remove(old.categories, old.theme), new.theme));
  end if;

  if coalesce(array_ndims(new.categories), 0) <> 1 or array_lower(new.categories, 1) <> 1 then
    raise exception using errcode = '23514', message = 'Choose one or more attraction categories.';
  end if;
  if array_position(new.categories, null) is not null
    or cardinality(new.categories) <> (select count(distinct n) from unnest(new.categories) as n) then
    raise exception using errcode = '23514', message = 'Choose one or more distinct attraction categories.';
  end if;

  -- Match the locking order used by category removal; prevent concurrent
  -- deletion of any referenced category, not just the compatibility value.
  perform c.name from public.glasgow_attraction_categories c
    where c.name = any(new.categories) order by c.name for key share;
  get diagnostics matched = row_count;
  if matched <> cardinality(new.categories) then
    raise exception using errcode = '23503', message = 'An attraction category no longer exists.';
  end if;
  new.theme := new.categories[1];
  return new;
end;
$$;
-- Row locks require table UPDATE privilege, which is intentionally not granted
-- to API roles. The trigger only takes locks, validates, and adjusts NEW.
revoke all on function glasgow_walks_private.sync_attraction_categories() from public, anon, authenticated;
drop trigger if exists sync_attraction_categories on public.glasgow_attractions;
create trigger sync_attraction_categories before insert or update of theme, categories on public.glasgow_attractions
  for each row execute function glasgow_walks_private.sync_attraction_categories();

-- The old foreign key only protects the first category. Also protect all
-- other memberships from direct SQL deletion or renaming of referenced names.
create or replace function glasgow_walks_private.guard_assigned_categories()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if TG_OP = 'UPDATE' and new.name = old.name then return new; end if;
  if exists (select 1 from public.glasgow_attractions a where a.categories @> array[old.name]) then
    raise exception using errcode = '23503', message = 'Reassign attractions before removing or renaming their category.';
  end if;
  if TG_OP = 'DELETE' then return old; end if;
  return new;
end;
$$;
revoke all on function glasgow_walks_private.guard_assigned_categories() from public, anon, authenticated;
drop trigger if exists guard_assigned_categories on public.glasgow_attraction_categories;
create trigger guard_assigned_categories before delete or update of name on public.glasgow_attraction_categories
  for each row execute function glasgow_walks_private.guard_assigned_categories();

-- Category management is one atomic, administrator-only operation. Keep the
-- curated-walk query dynamic so this upgrade also works before walks are set up.
create or replace function public.list_attraction_category_usage()
returns table(category_name text, attraction_count bigint, curated_walk_count bigint)
language plpgsql stable security definer set search_path = '' as $$
declare
  v_name text;
  v_attractions bigint;
  v_walks bigint;
begin
  if not coalesce(public.is_attraction_admin(), false) then
    raise exception using errcode = '42501', message = 'Administrator access is required.';
  end if;

  for v_name in
    select c.name from public.glasgow_attraction_categories as c order by c.name
  loop
    select count(*) into v_attractions
      from public.glasgow_attractions as a where a.categories @> array[v_name];
    v_walks := 0;
    if pg_catalog.to_regclass('public.glasgow_curated_walks') is not null then
      execute 'select count(*) from public.glasgow_curated_walks where theme = $1'
        into v_walks using v_name;
    end if;
    return query select v_name, v_attractions, v_walks;
  end loop;
end;
$$;
revoke all on function public.list_attraction_category_usage() from public, anon;
grant execute on function public.list_attraction_category_usage() to authenticated;

create or replace function public.remove_attraction_category(
  p_category_name text,
  p_replacement_name text,
  p_expected_attractions bigint,
  p_expected_curated_walks bigint
)
returns table(attractions_moved bigint, curated_walks_moved bigint)
language plpgsql security definer set search_path = '' as $$
declare
  v_attractions bigint;
  v_walks bigint := 0;
  v_locked bigint;
  v_changed bigint;
begin
  if not coalesce(public.is_attraction_admin(), false) then
    raise exception using errcode = '42501', message = 'Administrator access is required.';
  end if;
  if p_category_name is null or p_replacement_name is null
    or pg_catalog.btrim(p_category_name) = ''
    or pg_catalog.btrim(p_replacement_name) = ''
    or pg_catalog.lower(p_category_name) = pg_catalog.lower(p_replacement_name)
    or p_expected_attractions is null or p_expected_attractions < 0
    or p_expected_curated_walks is null or p_expected_curated_walks < 0 then
    raise exception using errcode = '22023', message = 'Choose an existing category and a different replacement.';
  end if;

  -- Use a consistent lock order so concurrent removals cannot leave either
  -- source partially reassigned. Foreign keys block new references meanwhile.
  perform c.name
    from public.glasgow_attraction_categories as c
    where c.name in (p_category_name, p_replacement_name)
    order by c.name for update;
  get diagnostics v_locked = row_count;
  if v_locked <> 2 then
    raise exception using errcode = 'P0002', message = 'A selected category no longer exists. Refresh and try again.';
  end if;

  select count(*) into v_attractions
    from public.glasgow_attractions as a where a.categories @> array[p_category_name];
  if pg_catalog.to_regclass('public.glasgow_curated_walks') is not null then
    execute 'select count(*) from public.glasgow_curated_walks where theme = $1'
      into v_walks using p_category_name;
  end if;
  if v_attractions <> p_expected_attractions or v_walks <> p_expected_curated_walks then
    raise exception using errcode = '40001',
      message = 'Category usage changed while you were reviewing it. Refresh the counts and confirm again.';
  end if;

  update public.glasgow_attractions as a set categories = case
    when p_replacement_name = any(a.categories) then array_remove(a.categories, p_category_name)
    else array_replace(a.categories, p_category_name, p_replacement_name)
  end where a.categories @> array[p_category_name];
  get diagnostics v_changed = row_count;
  if v_changed <> v_attractions then
    raise exception using errcode = '40001', message = 'Attractions changed during category removal. Refresh and try again.';
  end if;

  if pg_catalog.to_regclass('public.glasgow_curated_walks') is not null then
    execute 'update public.glasgow_curated_walks set theme = $1 where theme = $2'
      using p_replacement_name, p_category_name;
    get diagnostics v_changed = row_count;
    if v_changed <> v_walks then
      raise exception using errcode = '40001', message = 'Curated walks changed during category removal. Refresh and try again.';
    end if;
  end if;

  delete from public.glasgow_attraction_categories as c where c.name = p_category_name;
  get diagnostics v_changed = row_count;
  if v_changed <> 1 then
    raise exception using errcode = '40001', message = 'The category changed during removal. Refresh and try again.';
  end if;

  return query select v_attractions, v_walks;
end;
$$;
revoke all on function public.remove_attraction_category(text, text, bigint, bigint) from public, anon;
grant execute on function public.remove_attraction_category(text, text, bigint, bigint) to authenticated;
-- Additive extension to an installed Wander Glasgow Supabase project.
create table if not exists public.glasgow_starting_areas (
  id text primary key check (char_length(id) between 1 and 200 and id <> 'gps'),
  name text not null check (
    name = btrim(name) and char_length(name) between 2 and 80
    and lower(name) <> 'my location'
  ),
  latitude double precision not null check (latitude between -90 and 90),
  longitude double precision not null check (longitude between -180 and 180),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index if not exists glasgow_starting_areas_name_unique
  on public.glasgow_starting_areas (lower(name));
drop trigger if exists starting_area_timestamps on public.glasgow_starting_areas;
create trigger starting_area_timestamps before insert or update on public.glasgow_starting_areas
  for each row execute function glasgow_walks_private.attraction_timestamps();

alter table public.glasgow_starting_areas enable row level security;
revoke all on public.glasgow_starting_areas from public, anon, authenticated;
grant select on public.glasgow_starting_areas to anon, authenticated;
grant insert, update, delete on public.glasgow_starting_areas to authenticated;
drop policy if exists "Visitors read starting areas" on public.glasgow_starting_areas;
create policy "Visitors read starting areas" on public.glasgow_starting_areas
  for select to anon, authenticated using (true);
drop policy if exists "Authorised administrators manage starting areas" on public.glasgow_starting_areas;
create policy "Authorised administrators manage starting areas" on public.glasgow_starting_areas
  for all to authenticated using ((select public.is_attraction_admin()))
  with check ((select public.is_attraction_admin()));

-- A private seed marker preserves both edits and deletions across repeated upgrades.
do $area_seed$
begin
  if not exists (select 1 from glasgow_walks_private.seed_history where seed_key = 'initial-starting-areas') then
    insert into public.glasgow_starting_areas (id, name, latitude, longitude) values
      ('centre', 'City centre', 55.8609, -4.2514),
      ('west', 'West End', 55.8745, -4.2916),
      ('east', 'East End', 55.8545, -4.2372)
      on conflict do nothing;
    insert into glasgow_walks_private.seed_history (seed_key) values ('initial-starting-areas');
  end if;
end;
$area_seed$;
-- Incremental extension: existing attractions and administrator access are unchanged.
create table if not exists public.glasgow_curated_walks (
  id text primary key check (char_length(id) between 1 and 200),
  title text not null check (char_length(btrim(title)) between 3 and 200),
  subtitle text not null default '' check (char_length(subtitle) <= 1000),
  theme text not null,
  stops jsonb not null default '[]'::jsonb check (public.glasgow_valid_walk_stops(stops)),
  distance_km double precision not null default 0 check (distance_km between 0 and 100),
  minutes integer not null default 0 check (minutes between 0 and 10000),
  published boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (not published or (
    jsonb_array_length(stops) >= 2 and char_length(btrim(subtitle)) >= 10 and distance_km > 0 and minutes > 0
  ))
);
alter table public.glasgow_curated_walks drop constraint if exists glasgow_curated_walks_theme_fkey;
alter table public.glasgow_curated_walks add constraint glasgow_curated_walks_theme_fkey
  foreign key (theme) references public.glasgow_attraction_categories(name);
create unique index if not exists glasgow_curated_walks_title_unique
  on public.glasgow_curated_walks (lower(btrim(title)));
drop trigger if exists curated_walk_timestamps on public.glasgow_curated_walks;
create trigger curated_walk_timestamps before insert or update on public.glasgow_curated_walks
  for each row execute function glasgow_walks_private.attraction_timestamps();

alter table public.glasgow_curated_walks enable row level security;
revoke all on public.glasgow_curated_walks from public, anon, authenticated;
grant select on public.glasgow_curated_walks to anon, authenticated;
grant insert, update, delete on public.glasgow_curated_walks to authenticated;
drop policy if exists "Visitors read published walks" on public.glasgow_curated_walks;
create policy "Visitors read published walks" on public.glasgow_curated_walks
  for select to anon, authenticated using (published = true);
drop policy if exists "Authorised administrators manage walks" on public.glasgow_curated_walks;
create policy "Authorised administrators manage walks" on public.glasgow_curated_walks
  for all to authenticated using ((select public.is_attraction_admin()))
  with check ((select public.is_attraction_admin()));
do $walk_seed$
begin
  if not exists (select 1 from glasgow_walks_private.seed_history where seed_key = 'initial-curated-walks') then
    insert into public.glasgow_curated_walks (id, title, subtitle, theme, stops, distance_km, minutes, published)
    values
('art-mile', 'The Art School to the river', 'Mackintosh lines, civic grandeur and the city’s most loved collection.', 'Art', '[{"name":"Glasgow School of Art","place":"Renfrew Street","lat":55.8653,"lon":-4.2631,"story":"The Mackintosh building is a landmark of modern design, badly damaged by fire in 2018. This stop is an exterior viewpoint; do not expect access to the building."},{"name":"The Lighthouse","place":"Mitchell Lane","lat":55.8596561,"lon":-4.255458,"story":"A former newspaper building designed by Mackintosh, later used as a centre for architecture and design. Admire the exterior; check official access information before planning an indoor visit."},{"name":"Gallery of Modern Art","place":"Royal Exchange Square","lat":55.8601675,"lon":-4.2526408,"story":"GoMA occupies a handsome neoclassical mansion in the middle of the city. Its changing exhibitions put international contemporary art in a very Glasgow setting."},{"name":"Barras Art and Design","place":"Gallowgate","lat":55.8545597,"lon":-4.2372088,"story":"A lively East End market area with a long tradition of independent makers, vintage finds and street-level creativity."}]'::jsonb, 2.9, 39, true),
('kelvingrove-culture', 'West End wonders', 'An art collection, university cloisters and West End lanes.', 'Art', '[{"name":"Kelvingrove Art Gallery and Museum","place":"Argyle Street","lat":55.8686,"lon":-4.2905,"story":"A Glasgow favourite since 1901, with everything from Salvador Dalí to natural history beneath its ornate red sandstone roof."},{"name":"University of Glasgow Cloisters","place":"University Avenue","lat":55.8716587,"lon":-4.2883961,"story":"The vaulted arches beneath the Gilbert Scott building are among the city’s most memorable spaces. Look up: every stone seems to have a story."},{"name":"Ashton Lane","place":"Hillhead","lat":55.8736982,"lon":-4.2931079,"story":"A cobbled lane tucked behind Byres Road, known for its little lights, old tenements and lively independent bars."}]'::jsonb, 1.4, 19, true),
('sound-of-the-city', 'The sound of the city', 'From the Barrowlands glow to the venues that made a scene.', 'Music', '[{"name":"Barrowland Ballroom","place":"Gallowgate","lat":55.855084,"lon":-4.2367353,"story":"The neon arch has welcomed generations of gig-goers. Opened in 1934, the Barrowland remains one of the UK’s most treasured live music rooms."},{"name":"St Luke’s","place":"Gallowgate","lat":55.8546665,"lon":-4.2345948,"story":"A beautifully restored former church turned music and arts venue, right in the heart of the East End."},{"name":"The Britannia Panopticon","place":"Trongate","lat":55.8569611,"lon":-4.2470152,"story":"The world’s oldest surviving music hall. Stan Laurel made his stage debut here in 1906."},{"name":"King Tut’s Wah Wah Hut","place":"St Vincent Street","lat":55.862618,"lon":-4.2649646,"story":"A tiny room with a huge reputation: Oasis were famously signed after playing here in 1993."}]'::jsonb, 2.7, 37, true),
('west-end-sessions', 'West End after hours', 'A mellow ramble through record shops, old halls and gig-night streets.', 'Music', '[{"name":"Òran Mór","place":"Byres Road","lat":55.8775552,"lon":-4.2897025,"story":"A former church with a painted ceiling and a second life as a celebrated venue for music, theatre and the short lunchtime play."},{"name":"The Doublet","place":"Park Road","lat":55.8730818,"lon":-4.2793522,"story":"A snug neighbourhood institution: a good place to pause and imagine the West End between gigs."},{"name":"The Hug and Pint","place":"Great Western Road","lat":55.8722036,"lon":-4.2723707,"story":"An intimate independent venue where Glasgow’s adventurous live music scene keeps finding new voices."}]'::jsonb, 1.5, 21, true),
('medieval-glasgow', 'Old Glasgow, layer by layer', 'Follow the oldest streets from the cathedral down to the river.', 'History', '[{"name":"Glasgow Cathedral","place":"Castle Street","lat":55.8629,"lon":-4.2344,"story":"The city’s medieval heart, and one of Scotland’s finest surviving Gothic buildings. St Mungo’s tomb lies in the lower church."},{"name":"The Necropolis","place":"Castle Street","lat":55.8622,"lon":-4.2298,"story":"A Victorian garden cemetery on a hill above the cathedral, with elaborate monuments and a remarkable panorama."},{"name":"Provand’s Lordship","place":"Castle Street","lat":55.8623705,"lon":-4.2369257,"story":"Built around 1471, this is Glasgow’s oldest surviving house. The adjoining St Nicholas Garden is a peaceful pocket of medieval-inspired planting."},{"name":"Trongate","place":"City Centre","lat":55.8557,"lon":-4.248,"story":"One of Glasgow’s oldest streets, once the way in from the east and still lined with layers of civic and mercantile history."}]'::jsonb, 2.8, 38, true),
('merchant-city', 'Merchants, makers & monuments', 'A city-centre walk through Glasgow’s mercantile past.', 'History', '[{"name":"George Square","place":"City Chambers","lat":55.861,"lon":-4.2505,"story":"Surrounded by Victorian architecture and monuments, the square has been Glasgow’s civic gathering place since the 18th century."},{"name":"City Chambers","place":"George Square","lat":55.8608,"lon":-4.2498,"story":"The grand marble staircase and Italianate façade tell the story of the wealth and confidence of Victorian Glasgow."},{"name":"Merchant City","place":"Trongate","lat":55.8552,"lon":-4.247,"story":"Warehouses built for tobacco and textile merchants have become a district of independent shops, studios and restaurants."},{"name":"Clyde Street","place":"River Clyde","lat":55.8565,"lon":-4.2513,"story":"Look south to the Clyde, once the engine room of shipbuilding and trade that gave Glasgow its global reach."}]'::jsonb, 1.3, 18, true),
('football-glasgow', 'Football’s East End', 'Stadium architecture, local pride and the city’s match-day rituals.', 'Sport', '[{"name":"Celtic Park","place":"Kerrydale Street","lat":55.8501815,"lon":-4.2068227,"story":"One of Europe’s largest club grounds. Celtic was founded in 1888 with charitable aims; the club moved to this stadium site in 1892."},{"name":"Barrowfield","place":"East End","lat":55.851342,"lon":-4.2125805,"story":"An East End neighbourhood with deep links to Glasgow football and the club’s historic training ground. This is a street-level stop, not a training-ground visit."},{"name":"Emirates Arena","place":"London Road","lat":55.8464908,"lon":-4.2085735,"story":"A striking indoor arena and velodrome, built for the 2014 Commonwealth Games and home to Scotland’s national cycling centre."}]'::jsonb, 1.7, 24, true),
('commonwealth-mile', 'Commonwealth stories', 'The lasting legacy of Glasgow 2014, found on foot.', 'Sport', '[{"name":"Glasgow Green","place":"Saltmarket","lat":55.8497,"lon":-4.233,"story":"The city’s oldest public park is beside the Glasgow National Hockey Centre, which hosted hockey during the 2014 Commonwealth Games."},{"name":"Sir Chris Hoy Velodrome","place":"London Road","lat":55.8473824,"lon":-4.207985,"story":"Named for the six-time Olympic cycling champion, the velodrome helped put Glasgow on the international sporting map."},{"name":"Celtic Park","place":"Kerrydale Street","lat":55.8501815,"lon":-4.2068227,"story":"Celtic Park hosted the opening ceremony of the 2014 Commonwealth Games. Admire the stadium exterior and check access arrangements before visiting."}]'::jsonb, 2.4, 32, true)
    on conflict do nothing;
    insert into glasgow_walks_private.seed_history (seed_key) values ('initial-curated-walks');
  end if;
end;
$walk_seed$;

do $seed$
begin
  if not exists (select 1 from glasgow_walks_private.seed_history where seed_key = 'initial-catalogue') then
    insert into public.glasgow_attractions (id, name, description, place, theme, latitude, longitude, published)
    values
('glasgow-school-of-art', 'Glasgow School of Art', 'The Mackintosh building is a landmark of modern design, badly damaged by fire in 2018. This stop is an exterior viewpoint; do not expect access to the building.', 'Renfrew Street', 'Art', 55.8653, -4.2631, true),
('lighthouse', 'The Lighthouse', 'A former newspaper building designed by Mackintosh, later used as a centre for architecture and design. Admire the exterior; check official access information before planning an indoor visit.', 'Mitchell Lane', 'Art', 55.8596561, -4.255458, true),
('gallery-of-modern-art', 'Gallery of Modern Art', 'GoMA occupies a handsome neoclassical mansion in the middle of the city. Its changing exhibitions put international contemporary art in a very Glasgow setting.', 'Royal Exchange Square', 'Art', 55.8601675, -4.2526408, true),
('barras-art-and-design', 'Barras Art and Design', 'A lively East End market area with a long tradition of independent makers, vintage finds and street-level creativity.', 'Gallowgate', 'Art', 55.8545597, -4.2372088, true),
('kelvingrove-art-gallery-and-museum', 'Kelvingrove Art Gallery and Museum', 'A Glasgow favourite since 1901, with everything from Salvador Dalí to natural history beneath its ornate red sandstone roof.', 'Argyle Street', 'Art', 55.8686, -4.2905, true),
('university-of-glasgow-cloisters', 'University of Glasgow Cloisters', 'The vaulted arches beneath the Gilbert Scott building are among the city’s most memorable spaces. Look up: every stone seems to have a story.', 'University Avenue', 'Art', 55.8716587, -4.2883961, true),
('ashton-lane', 'Ashton Lane', 'A cobbled lane tucked behind Byres Road, known for its little lights, old tenements and lively independent bars.', 'Hillhead', 'Art', 55.8736982, -4.2931079, true),
('barrowland-ballroom', 'Barrowland Ballroom', 'The neon arch has welcomed generations of gig-goers. Opened in 1934, the Barrowland remains one of the UK’s most treasured live music rooms.', 'Gallowgate', 'Music', 55.855084, -4.2367353, true),
('st-luke-s', 'St Luke’s', 'A beautifully restored former church turned music and arts venue, right in the heart of the East End.', 'Gallowgate', 'Music', 55.8546665, -4.2345948, true),
('britannia-panopticon', 'The Britannia Panopticon', 'The world’s oldest surviving music hall. Stan Laurel made his stage debut here in 1906.', 'Trongate', 'Music', 55.8569611, -4.2470152, true),
('king-tut-s-wah-wah-hut', 'King Tut’s Wah Wah Hut', 'A tiny room with a huge reputation: Oasis were famously signed after playing here in 1993.', 'St Vincent Street', 'Music', 55.862618, -4.2649646, true),
('oran-mor', 'Òran Mór', 'A former church with a painted ceiling and a second life as a celebrated venue for music, theatre and the short lunchtime play.', 'Byres Road', 'Music', 55.8775552, -4.2897025, true),
('doublet', 'The Doublet', 'A snug neighbourhood institution: a good place to pause and imagine the West End between gigs.', 'Park Road', 'Music', 55.8730818, -4.2793522, true),
('hug-and-pint', 'The Hug and Pint', 'An intimate independent venue where Glasgow’s adventurous live music scene keeps finding new voices.', 'Great Western Road', 'Music', 55.8722036, -4.2723707, true),
('glasgow-cathedral', 'Glasgow Cathedral', 'The city’s medieval heart, and one of Scotland’s finest surviving Gothic buildings. St Mungo’s tomb lies in the lower church.', 'Castle Street', 'History', 55.8629, -4.2344, true),
('necropolis', 'The Necropolis', 'A Victorian garden cemetery on a hill above the cathedral, with elaborate monuments and a remarkable panorama.', 'Castle Street', 'History', 55.8622, -4.2298, true),
('provand-s-lordship', 'Provand’s Lordship', 'Built around 1471, this is Glasgow’s oldest surviving house. The adjoining St Nicholas Garden is a peaceful pocket of medieval-inspired planting.', 'Castle Street', 'History', 55.8623705, -4.2369257, true),
('trongate', 'Trongate', 'One of Glasgow’s oldest streets, once the way in from the east and still lined with layers of civic and mercantile history.', 'City Centre', 'History', 55.8557, -4.248, true),
('george-square', 'George Square', 'Surrounded by Victorian architecture and monuments, the square has been Glasgow’s civic gathering place since the 18th century.', 'City Chambers', 'History', 55.861, -4.2505, true),
('city-chambers', 'City Chambers', 'The grand marble staircase and Italianate façade tell the story of the wealth and confidence of Victorian Glasgow.', 'George Square', 'History', 55.8608, -4.2498, true),
('merchant-city', 'Merchant City', 'Warehouses built for tobacco and textile merchants have become a district of independent shops, studios and restaurants.', 'Trongate', 'History', 55.8552, -4.247, true),
('clyde-street', 'Clyde Street', 'Look south to the Clyde, once the engine room of shipbuilding and trade that gave Glasgow its global reach.', 'River Clyde', 'History', 55.8565, -4.2513, true),
('celtic-park', 'Celtic Park', 'Celtic Park hosted the opening ceremony of the 2014 Commonwealth Games. Admire the stadium exterior and check access arrangements before visiting.', 'Kerrydale Street', 'Sport', 55.8501815, -4.2068227, true),
('barrowfield', 'Barrowfield', 'An East End neighbourhood with deep links to Glasgow football and the club’s historic training ground. This is a street-level stop, not a training-ground visit.', 'East End', 'Sport', 55.851342, -4.2125805, true),
('emirates-arena', 'Emirates Arena', 'A striking indoor arena and velodrome, built for the 2014 Commonwealth Games and home to Scotland’s national cycling centre.', 'London Road', 'Sport', 55.8464908, -4.2085735, true),
('glasgow-green', 'Glasgow Green', 'The city’s oldest public park is beside the Glasgow National Hockey Centre, which hosted hockey during the 2014 Commonwealth Games.', 'Saltmarket', 'Sport', 55.8497, -4.233, true),
('sir-chris-hoy-velodrome', 'Sir Chris Hoy Velodrome', 'Named for the six-time Olympic cycling champion, the velodrome helped put Glasgow on the international sporting map.', 'London Road', 'Sport', 55.8473824, -4.207985, true)
    on conflict do nothing;
    insert into glasgow_walks_private.seed_history (seed_key) values ('initial-catalogue');
  end if;
end;
$seed$;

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
