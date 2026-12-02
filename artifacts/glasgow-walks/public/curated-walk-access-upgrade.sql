begin;
-- Stop snapshot validator for fresh or already configured curated-walk storage.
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
