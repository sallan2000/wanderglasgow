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

commit;
