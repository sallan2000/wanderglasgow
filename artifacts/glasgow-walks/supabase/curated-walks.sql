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