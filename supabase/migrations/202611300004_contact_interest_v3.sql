begin;

create or replace function public.refresh_contact_interest_score(
  p_contact_id uuid,
  p_stage text,
  p_timeline text,
  p_state text,
  p_blocker text,
  p_agent_owner uuid default null
)
returns setof public.contacts
language plpgsql
security invoker
set search_path = ''
as $$
declare
  contact public.contacts;
  criteria public.buyer_searches;
  buying boolean;
  land boolean;
  known_type boolean;
  points jsonb;
  penalties jsonb;
  total integer;
begin
  select c.* into contact
  from public.contacts c
  where c.id = p_contact_id and not c.archived and c.canonical_contact_id is null
    and (p_agent_owner is null or c.assigned_to = p_agent_owner)
  for update;
  if not found then return; end if;

  select s.* into criteria from public.buyer_searches s
  where s.contact_id = contact.id and s.status = 'active'
  order by s.updated_at desc, s.id limit 1;

  buying := contact.request_type in ('Achat', 'Terrain')
    or contact.contact_role in ('BUYER', 'BOTH') or criteria.id is not null;
  land := contact.request_type = 'Terrain' or coalesce('land' = any(criteria.property_types), false);
  known_type := land or coalesce(criteria.property_types && array[
    'apartment', 'house', 'commercial', 'parking', 'other'
  ], false);

  points := jsonb_build_object(
    'stage', case coalesce(p_stage, '')
      when 'exploring' then 6 when 'needs' then 10 when 'defined' then 15 when 'price_confirmed' then 18
      when 'market_started' then 21 when 'visits_started' then 24 when 'ready' then 25
      when 'negotiating' then 27 when 'signing' then 30 else 0 end,
    'timeline', case coalesce(p_timeline, '')
      when 'over_12_months' then 2 when '6_to_12_months' then 5 when 'later' then 5
      when '4_to_6_months' then 9 when '3_to_4_months' then 12 when 'medium' then 12
      when '2_to_3_months' then 14 when '1_to_2_months' then 16
      when '2_weeks_to_1_month' then 18 when 'under_2_weeks' then 20 when 'soon' then 20 else 0 end,
    'description', case when nullif(btrim(contact.message), '') is not null then 5 else 0 end,
    'budget', case when criteria.min_budget >= 0 or criteria.max_budget >= 0 or contact.estimated_budget >= 0
      then case when buying then 15 else 25 end else 0 end,
    'city', case when nullif(btrim(contact.city), '') is not null
        or exists (select from unnest(criteria.cities) as city where btrim(city) <> '')
      then case when buying then 10 else 20 end else 0 end,
    'propertyType', case when buying and known_type then case when land then 5 else 8 end else 0 end,
    'surface', case when buying and criteria.min_surface > 0 then case when land then 5 else 7 end else 0 end,
    'rooms', case when buying and not land and criteria.min_rooms > 0 and trunc(criteria.min_rooms) = criteria.min_rooms then 5 else 0 end,
    'constructibility', case when buying and land and criteria.land_buildable is not null then 6 else 0 end,
    'servicing', case when buying and land and criteria.land_serviced is not null then 4 else 0 end
  );
  penalties := jsonb_build_object(
    'state', case p_state when 'postponed' then -12 when 'paused' then -25 when 'withdrawn' then -100 else 0 end,
    'blocker', case when p_state = 'withdrawn' then 0 else case p_blocker
      when 'sale_required' then -8 when 'administrative' then -15 when 'funding_declined' then -20 else 0 end end
  );
  select sum(value::integer) into total from jsonb_each_text(points || (
    jsonb_build_object('statePenalty', penalties->'state', 'blockerPenalty', penalties->'blocker')
  ));

  return query update public.contacts
  set interest_score = greatest(0, least(100, total)),
      interest_score_basis = jsonb_build_object(
        'version', 3, 'stage', nullif(p_stage, ''), 'timeline', nullif(p_timeline, ''),
        'state', nullif(p_state, ''), 'blocker', nullif(p_blocker, ''),
        'points', points, 'penalties', penalties
      )
  where id = contact.id
  returning *;
end;
$$;

revoke all on function public.refresh_contact_interest_score(uuid, text, text, text, text, uuid) from public, anon, authenticated;
grant execute on function public.refresh_contact_interest_score(uuid, text, text, text, text, uuid) to service_role;

do $$
declare entry record;
begin
  for entry in
    select c.id, c.interest_score_basis as basis
    from public.contacts c
    where not c.archived and c.canonical_contact_id is null
      and (c.interest_score is null or c.interest_score_basis is not null)
      and (c.interest_score_basis->>'version') is distinct from '3'
      and (c.interest_score_basis is not null
        or c.request_type in ('Achat', 'Terrain', 'Vente', 'Vendeur', 'Estimation', 'Autre')
        or c.contact_role in ('BUYER', 'SELLER', 'BOTH')
        or exists (select from public.buyer_searches s where s.contact_id = c.id and s.status = 'active'))
    for update
  loop
    perform public.refresh_contact_interest_score(
      entry.id, entry.basis->>'stage', entry.basis->>'timeline', entry.basis->>'state', entry.basis->>'blocker'
    );
  end loop;
end;
$$;

commit;
