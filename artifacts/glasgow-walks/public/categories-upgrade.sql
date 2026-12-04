begin;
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
commit;
notify pgrst, 'reload schema';
