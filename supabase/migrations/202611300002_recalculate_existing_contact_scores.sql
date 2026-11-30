begin;

with candidates as (
  select
    c.id,
    c.interest_score_basis->>'stage' as stage,
    c.interest_score_basis->>'timeline' as timeline,
    c.request_type in ('Achat', 'Terrain')
      or c.contact_role in ('BUYER', 'BOTH')
      or search.id is not null as buying,
    c.request_type = 'Terrain' or coalesce('land' = any(search.property_types), false) as land,
    c.request_type = 'Terrain' or coalesce(search.property_types && array[
      'apartment', 'house', 'land', 'commercial', 'parking', 'other'
    ], false) as known_property_type,
    nullif(btrim(c.message), '') is not null as has_description,
    nullif(btrim(c.city), '') is not null or exists (
      select from unnest(search.cities) as city where btrim(city) <> ''
    ) as has_city,
    coalesce(search.max_budget, c.estimated_budget) >= 0 as has_budget,
    search.min_surface > 0 as has_surface,
    search.min_rooms > 0 and trunc(search.min_rooms) = search.min_rooms as has_rooms,
    search.land_buildable is not null as has_constructibility,
    search.land_serviced is not null as has_servicing
  from public.contacts c
  left join lateral (
    select s.* from public.buyer_searches s
    where s.contact_id = c.id and s.status = 'active'
    order by s.updated_at desc, s.id
    limit 1
  ) search on true
  where not c.archived and c.canonical_contact_id is null
    and (c.interest_score is null or c.interest_score_basis is not null)
    and (c.interest_score_basis->>'version') is distinct from '2'
    and (
      c.interest_score_basis is not null
      or c.request_type in ('Achat', 'Terrain', 'Vente', 'Vendeur', 'Estimation', 'Autre')
      or c.contact_role in ('BUYER', 'SELLER', 'BOTH')
      or search.id is not null
    )
),
scored as (
  select id, stage, timeline, jsonb_build_object(
    'stage', case stage when 'ready' then 25 when 'defined' then 15 when 'exploring' then 5 else 0 end,
    'timeline', case timeline when 'soon' then 20 when 'medium' then 12 when 'later' then 5 else 0 end,
    'description', case when has_description then 5 else 0 end,
    'budget', case when has_budget then case when buying then 15 else 30 end else 0 end,
    'city', case when has_city then case when buying then 10 else 20 end else 0 end,
    'propertyType', case when buying and known_property_type then case when land then 5 else 10 end else 0 end,
    'surface', case when buying and has_surface then 8 else 0 end,
    'rooms', case when buying and not land and has_rooms then 7 else 0 end,
    'constructibility', case when buying and land and has_constructibility then 7 else 0 end,
    'servicing', case when buying and land and has_servicing then 5 else 0 end
  ) as points
  from candidates
)
update public.contacts c
set interest_score = (select sum(point::integer) from jsonb_each_text(scored.points) as detail(criterion, point)),
    interest_score_basis = jsonb_build_object(
      'version', 2, 'stage', scored.stage, 'timeline', scored.timeline, 'points', scored.points, 'backfilled', true
    )
from scored
where c.id = scored.id and not c.archived and c.canonical_contact_id is null
  and (c.interest_score is null or c.interest_score_basis is not null)
  and (c.interest_score_basis->>'version') is distinct from '2';

commit;
